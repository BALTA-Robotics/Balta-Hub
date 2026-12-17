// Adres eskiden tarayıcı uygulamasıydı; kayıtlı eski kopya varsa kaldır.
navigator.serviceWorker?.getRegistrations().then((list) => list.forEach((r) => r.unregister()));
