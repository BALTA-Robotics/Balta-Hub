// Balta Hub Windows uygulaması. Ekranlar .exe'nin içindedir; internete yalnızca /api istekleri çıkar.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Balta Hub")]
[assembly: AssemblyProduct("Balta Hub")]
[assembly: AssemblyCompany("Balta Robotics 10213")]
[assembly: AssemblyVersion("8.0.0.0")]

static class Program
{
    public const int Version = 8;
    public static readonly string Home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BaltaHub");

    public static byte[] Resource(string name)
    {
        using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
        {
            if (s == null) return null;
            var data = new byte[s.Length];
            int at = 0, n;
            while (at < data.Length && (n = s.Read(data, at, data.Length - at)) > 0) at += n;
            return data;
        }
    }

    // --arka: Windows açılışında pencere göstermeden, saat yanındaki simgede başlar.
    public const string Background = "--arka";
    const string Lock = "BaltaHub10213";
    public static bool StartHidden;
    public static EventWaitHandle ShowRequest;

    [STAThread]
    static void Main(string[] args)
    {
        StartHidden = Array.IndexOf(args, Background) >= 0;
        bool first;
        using (var mutex = new Mutex(true, Lock, out first))
        {
            ShowRequest = new EventWaitHandle(false, EventResetMode.AutoReset, Lock + ".show");
            // İkinci kez açılırsa yeni pencere yok: çalışan uygulama öne gelir.
            if (!first) { if (!StartHidden) ShowRequest.Set(); return; }
            AppDomain.CurrentDomain.AssemblyResolve += (o, e) =>
            {
                byte[] dll = Resource("lib/" + new AssemblyName(e.Name).Name + ".dll");
                return dll == null ? null : Assembly.Load(dll);
            };
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Start();
        }
        // Güncellendiyse, kilit bırakıldıktan sonra yeni sürüm açılır.
        if (Updater.Restart) Process.Start(Application.ExecutablePath, Updater.RestartHidden ? Background : "");
    }

    // Ayrı metot: WebView2 sınıfları ancak AssemblyResolve hazır olduktan sonra yüklenebilir.
    [MethodImpl(MethodImplOptions.NoInlining)]
    static void Start()
    {
        string bin = Path.Combine(Home, "bin");
        Directory.CreateDirectory(bin);
        string loader = Path.Combine(bin, "WebView2Loader.dll");
        byte[] wanted = Resource("lib/WebView2Loader.dll");
        if (!File.Exists(loader) || new FileInfo(loader).Length != wanted.Length) File.WriteAllBytes(loader, wanted);
        CoreWebView2Environment.SetLoaderDllFolderPath(bin);
        Application.Run(new MainForm());
    }
}

class MainForm : Form
{
    const string Origin = "https://balta-hub.balta-hub.workers.dev";
    static readonly Dictionary<string, string> Types = new Dictionary<string, string> {
        { ".html", "text/html; charset=utf-8" }, { ".js", "text/javascript; charset=utf-8" }, { ".css", "text/css; charset=utf-8" },
        { ".svg", "image/svg+xml" }, { ".png", "image/png" }, { ".woff2", "font/woff2" }, { ".txt", "text/plain; charset=utf-8" } };
    readonly WebView2 view = new WebView2();
    readonly NotifyIcon tray = new NotifyIcon();
    readonly System.Windows.Forms.Timer daily = new System.Windows.Forms.Timer { Interval = 6 * 60 * 60 * 1000 };
    public bool Exiting;
    bool hidden = Program.StartHidden, loaded;

    public MainForm()
    {
        Text = "Balta Hub";
        BackColor = Color.FromArgb(14, 14, 16);
        ClientSize = new Size(1240, 800);
        MinimumSize = new Size(420, 560);
        StartPosition = FormStartPosition.CenterScreen;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        view.Dock = DockStyle.Fill;
        view.DefaultBackgroundColor = BackColor;
        Controls.Add(view);
        tray.Icon = Icon;
        tray.Text = "Balta Hub";
        tray.ContextMenu = new ContextMenu(new[] {
            new MenuItem("Aç", (o, a) => Reveal()),
            new MenuItem("Çıkış", (o, a) => { Exiting = true; Close(); }) });
        tray.MouseClick += (o, a) => { if (a.Button == MouseButtons.Left) Reveal(); };
        tray.BalloonTipClicked += (o, a) => { Reveal(); if (view.CoreWebView2 != null) view.CoreWebView2.ExecuteScriptAsync("location.hash='#/yenilikler'"); };
        tray.Visible = hidden || Autostart.Enabled;
        // Sürekli açık kalan uygulama da güncellensin.
        daily.Tick += (o, a) => { if (!Visible) Updater.Start(this, Origin); };
        daily.Start();
        ThreadPool.RegisterWaitForSingleObject(Program.ShowRequest, (s, t) => { if (IsHandleCreated) BeginInvoke((Action)Reveal); }, null, -1, false);
    }

    // Gizli başlarken pencere hiç gösterilmez ama sayfa yine yüklenir.
    protected override void SetVisibleCore(bool value)
    {
        if (hidden && !IsHandleCreated)
        {
            CreateHandle();
            BeginInvoke((Action)Init);
            value = false;
        }
        base.SetVisibleCore(value);
    }

    protected override void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        Init();
    }

    void Reveal()
    {
        hidden = false;
        Show();
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
    }

    // Açılışta başlatma açıksa çarpı uygulamayı kapatmaz, saat yanına indirir. Windows kapanırken engellenmez.
    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (e.CloseReason == CloseReason.UserClosing && !Exiting && Autostart.Enabled) { e.Cancel = true; Hide(); return; }
        tray.Visible = false;
        base.OnFormClosing(e);
    }

    [System.Runtime.InteropServices.DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

    // Windows 11'de başlık çubuğu da siyah ve altın olur; eskiler yok sayar.
    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        int caption = 0x1a1717, text = 0xeeecec, border = 0x332d2d; // BGR
        DwmSetWindowAttribute(Handle, 34, ref border, 4);
        DwmSetWindowAttribute(Handle, 35, ref caption, 4);
        DwmSetWindowAttribute(Handle, 36, ref text, 4);
    }

    async void Init()
    {
        if (loaded) return;
        loaded = true;
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.Home, "data"));
            await view.EnsureCoreWebView2Async(env);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            MessageBox.Show("Balta Hub için Microsoft Edge WebView2 gerekiyor. Şimdi indirme sayfası açılacak; kurup uygulamayı yeniden aç.", "Balta Hub");
            Process.Start("https://developer.microsoft.com/microsoft-edge/webview2/consumer/");
            Close();
            return;
        }
        CoreWebView2 web = view.CoreWebView2;
        web.Settings.AreDevToolsEnabled = false;
        web.Settings.IsStatusBarEnabled = false;
        web.Settings.AreBrowserAcceleratorKeysEnabled = false;
        web.Settings.AreDefaultContextMenusEnabled = true;
        web.AddWebResourceRequestedFilter(Origin + "/*", CoreWebView2WebResourceContext.All);
        web.WebResourceRequested += Serve;
        web.WebMessageReceived += OnMessage;
        // Uygulama dışına çıkan bağlantılar normal tarayıcıda açılır.
        web.NavigationStarting += (o, a) => { if (!IsApp(a.Uri)) { a.Cancel = true; OpenOutside(a.Uri); } };
        web.NewWindowRequested += (o, a) => { a.Handled = true; OpenOutside(a.Uri); };
        web.Navigate(Origin + "/");
        Updater.Start(this, Origin);
    }

    static bool IsApp(string uri) { return uri.StartsWith(Origin + "/", StringComparison.Ordinal) || uri.StartsWith("blob:" + Origin + "/", StringComparison.Ordinal); }
    static void OpenOutside(string uri) { if (uri.StartsWith("https://", StringComparison.Ordinal)) Process.Start(uri); }

    void Serve(object sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        string path = new Uri(e.Request.Uri).AbsolutePath;
        if (path.StartsWith("/api/", StringComparison.Ordinal)) return; // internete gider
        string name = path == "/" ? "index.html" : path.Substring(1);
        byte[] data = name == "platform.js" ? Encoding.UTF8.GetBytes("window.BALTA={platform:'windows',version:" + Program.Version + "}") : Program.Resource("app/" + name);
        string type;
        if (!Types.TryGetValue(Path.GetExtension(name), out type)) type = "application/octet-stream";
        var env = view.CoreWebView2.Environment;
        e.Response = data == null
            ? env.CreateWebResourceResponse(null, 404, "Not Found", "")
            : env.CreateWebResourceResponse(new MemoryStream(data), 200, "OK", "Content-Type: " + type + "\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-store\r\nContent-Security-Policy: " + Encoding.UTF8.GetString(Program.Resource("app/csp.txt")).Trim());
    }

    void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!IsApp(e.Source)) return;
        var json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        var m = json.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
        int id = (int)m["id"];
        string op = (string)m["op"], arg = (string)m["arg"];
        Action<string, string> send = (type, data) =>
        {
            string text = json.Serialize(new Dictionary<string, object> { { "id", id }, { "type", type }, { "data", data } });
            try { BeginInvoke((Action)(() => view.CoreWebView2.PostWebMessageAsJson(text))); } catch (InvalidOperationException) { /* pencere kapandı */ }
        };
        // Simge ve kayıt işleri arayüz iş parçacığında kalır.
        if (op == "notify" || op == "autostart")
        {
            try
            {
                if (op == "notify")
                {
                    if (tray.Visible && arg.Length > 0 && !(Visible && ContainsFocus)) tray.ShowBalloonTip(10000, "Balta Hub", arg.Length > 200 ? arg.Substring(0, 200) : arg, ToolTipIcon.None);
                    send("done", "");
                }
                else
                {
                    if (arg.Length > 0) { Autostart.Enabled = arg == "1"; tray.Visible = arg == "1"; }
                    send("done", Autostart.Enabled ? "1" : "0");
                }
            }
            catch (Exception ex) { send("error", ex.Message); }
            return;
        }
        ThreadPool.QueueUserWorkItem(_ =>
        {
            try { send("done", Ai.Run(op, arg, line => send("data", line))); }
            catch (Exception ex) { send("error", ex.Message); }
        });
    }
}

// Windows açılışında başlatma: yalnızca bu kullanıcının "Run" kaydındaki kendi satırımız yazılır veya silinir.
static class Autostart
{
    const string Key = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string Name = "BaltaHub";

    public static bool Enabled
    {
        get { using (var k = Registry.CurrentUser.OpenSubKey(Key)) return k != null && k.GetValue(Name) != null; }
        set
        {
            using (var k = Registry.CurrentUser.CreateSubKey(Key))
            {
                if (value) k.SetValue(Name, "\"" + Application.ExecutablePath + "\" " + Program.Background);
                else k.DeleteValue(Name, false);
            }
        }
    }
}

// Yeni sürüm varsa indirip .exe'nin yerine koyar. Yalnızca kendi adresimizden, https ile indirilir.
static class Updater
{
    public static bool Restart, RestartHidden;

    public static void Start(Form window, string origin)
    {
        string exe = Application.ExecutablePath;
        var opened = Stopwatch.StartNew();
        ThreadPool.QueueUserWorkItem(_ =>
        {
            try
            {
                if (File.Exists(exe + ".old")) File.Delete(exe + ".old");
                string me = Encoding.UTF8.GetString(Download(origin + "/api/me"));
                var match = System.Text.RegularExpressions.Regex.Match(me, "\"version\":(\\d+)");
                int latest = match.Success ? int.Parse(match.Groups[1].Value) : 0;
                if (latest <= Program.Version) return;
                File.WriteAllBytes(exe + ".new", Download(origin + "/BaltaHub.exe"));
                var info = FileVersionInfo.GetVersionInfo(exe + ".new");
                if (info.ProductName != "Balta Hub" || info.FileMajorPart != latest) { File.Delete(exe + ".new"); return; }
                File.Move(exe, exe + ".old"); // çalışan .exe silinemez ama adı değiştirilebilir
                try { File.Move(exe + ".new", exe); }
                catch { File.Move(exe + ".old", exe); throw; }
                // Yeni açıldıysa hemen yeniden başlar; kullanıcı çalışıyorsa sonraki açılışta yenisi gelir.
                window.BeginInvoke((Action)(() =>
                {
                    if (window.Visible && opened.Elapsed.TotalSeconds >= 20) return;
                    Restart = true; RestartHidden = !window.Visible;
                    ((MainForm)window).Exiting = true;
                    window.Close();
                }));
            }
            catch (Exception) { /* güncellenemedi: ekrandaki "Yeni sürümü indir" düğmesi kalır */ }
        });
    }

    // Bağlantı ara ara kopabildiği için birkaç kez denenir; yarım inen dosya kabul edilmez.
    static byte[] Download(string url)
    {
        for (int attempt = 1; ; attempt++)
        {
            try
            {
                var r = (HttpWebRequest)WebRequest.Create(url);
                r.UserAgent = "BaltaHub"; r.Timeout = 8000; r.ReadWriteTimeout = 30000;
                using (var res = r.GetResponse())
                using (var from = res.GetResponseStream())
                using (var to = new MemoryStream())
                {
                    from.CopyTo(to);
                    if (res.ContentLength > 0 && to.Length != res.ContentLength) throw new IOException("yarım");
                    return to.ToArray();
                }
            }
            catch (Exception) { if (attempt == 5) throw; }
        }
    }
}

// Öğrencinin bilgisayarındaki Ollama ile konuşur. Yalnızca bu dört işlem yapılabilir.
static class Ai
{
    const string Host = "http://127.0.0.1:11434";
    static string Exe { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\Ollama\ollama.exe"); } }

    public static string Run(string op, string arg, Action<string> onLine)
    {
        switch (op)
        {
            case "status": return Status();
            case "install": Install(onLine); return "";
            case "pull": EnsureRunning(); Stream("/api/pull", new JavaScriptSerializer().Serialize(new Dictionary<string, object> { { "model", arg } }), onLine); return "";
            case "chat": EnsureRunning(); Stream("/api/chat", arg, onLine); return "";
            default: throw new InvalidOperationException("Bilinmeyen işlem.");
        }
    }

    static string Tags()
    {
        var r = (HttpWebRequest)WebRequest.Create(Host + "/api/tags");
        r.Timeout = 2500; r.Proxy = null;
        try { using (var res = r.GetResponse()) using (var s = new StreamReader(res.GetResponseStream(), Encoding.UTF8)) return s.ReadToEnd(); }
        catch (WebException) { return null; }
    }

    static bool EnsureRunning()
    {
        if (Tags() != null) return true;
        if (!File.Exists(Exe)) throw new InvalidOperationException("AI bu bilgisayarda kurulu değil. AI sayfasından kurabilirsin.");
        Process.Start(new ProcessStartInfo(Exe, "serve") { UseShellExecute = false, CreateNoWindow = true });
        for (int i = 0; i < 30; i++) { Thread.Sleep(500); if (Tags() != null) return true; }
        throw new InvalidOperationException("Ollama başlatılamadı. Bilgisayarı yeniden başlatıp tekrar dene.");
    }

    static string Status()
    {
        var json = new JavaScriptSerializer();
        string tags = Tags();
        if (tags == null && File.Exists(Exe)) { EnsureRunning(); tags = Tags(); }
        var names = new List<string>();
        if (tags != null)
        {
            var all = json.Deserialize<Dictionary<string, object>>(tags);
            foreach (Dictionary<string, object> model in (System.Collections.ArrayList)all["models"]) names.Add((string)model["name"]);
        }
        return json.Serialize(new Dictionary<string, object> { { "installed", tags != null }, { "models", names } });
    }

    static void Stream(string path, string body, Action<string> onLine)
    {
        var r = (HttpWebRequest)WebRequest.Create(Host + path);
        r.Method = "POST"; r.ContentType = "application/json"; r.Proxy = null;
        r.Timeout = Timeout.Infinite; r.ReadWriteTimeout = 30 * 60 * 1000;
        byte[] data = Encoding.UTF8.GetBytes(body);
        using (var s = r.GetRequestStream()) s.Write(data, 0, data.Length);
        try
        {
            using (var res = r.GetResponse())
            using (var s = new StreamReader(res.GetResponseStream(), Encoding.UTF8))
            {
                string line;
                while ((line = s.ReadLine()) != null) if (line.Length > 0) onLine(line);
            }
        }
        catch (WebException ex)
        {
            if (ex.Response == null) throw;
            using (var s = new StreamReader(ex.Response.GetResponseStream(), Encoding.UTF8)) throw new InvalidOperationException("Ollama: " + s.ReadToEnd());
        }
    }

    static void Install(Action<string> progress)
    {
        string dir = Path.Combine(Program.Home, "setup");
        Directory.CreateDirectory(dir);
        string file = Path.Combine(dir, "OllamaSetup.exe");
        var r = (HttpWebRequest)WebRequest.Create("https://ollama.com/download/OllamaSetup.exe");
        r.UserAgent = "BaltaHub";
        using (var res = r.GetResponse())
        using (var from = res.GetResponseStream())
        using (var to = File.Create(file))
        {
            var buffer = new byte[1 << 16];
            long done = 0, total = res.ContentLength;
            int n, last = -1;
            while ((n = from.Read(buffer, 0, buffer.Length)) > 0)
            {
                to.Write(buffer, 0, n);
                done += n;
                int percent = total > 0 ? (int)(99 * done / total) : 0;
                if (percent != last) { last = percent; progress(percent.ToString()); }
            }
            if (total > 0 && done != total) throw new InvalidOperationException("İndirme yarıda kaldı. Tekrar dene.");
        }
        if (!SignedByOllama(file)) { File.Delete(file); throw new InvalidOperationException("İndirilen dosya doğrulanamadı, kurulmadı."); }
        progress("100");
        using (var p = Process.Start(new ProcessStartInfo(file, "/SILENT /NORESTART") { UseShellExecute = true }))
        {
            p.WaitForExit();
            if (p.ExitCode != 0) throw new InvalidOperationException("Ollama kurulumu tamamlanmadı.");
        }
        File.Delete(file);
        EnsureRunning();
    }

    // Windows imza denetimi: dosya bozulmamış ve Ollama tarafından imzalanmış olmalı.
    public static bool SignedByOllama(string file)
    {
        var info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
            "-NoProfile -NonInteractive -Command \"$s = Get-AuthenticodeSignature -LiteralPath $env:BALTA_FILE; [string]$s.Status + '|' + $s.SignerCertificate.Subject\"")
            { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true };
        info.EnvironmentVariables["BALTA_FILE"] = file;
        // PowerShell 7'den miras kalan modül yolu Windows PowerShell'i bozar.
        info.EnvironmentVariables.Remove("PSModulePath");
        using (var p = Process.Start(info))
        {
            string text = p.StandardOutput.ReadToEnd();
            p.WaitForExit();
            return text.StartsWith("Valid|", StringComparison.Ordinal) && text.IndexOf("O=Ollama Inc", StringComparison.OrdinalIgnoreCase) >= 0;
        }
    }
}
