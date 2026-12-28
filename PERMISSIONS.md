# İzin Gerekçeleri (Permission Justifications)

Bu belge, manifest.json dosyasında tanımlanan her iznin neden gerekli olduğunu açıklar.

## permissions

- **activeTab**: Kullanıcı uzantı simgesine tıkladığında aktif sekmeye erişim sağlar. `chrome.tabs.captureVisibleTab` API'si ile ekran görüntüsü yakalamak ve panel açıldığında önizleme göstermek için gereklidir. Önizleme saklanmaz.
- **downloads**: Dosya indirme işlemleri için gereklidir. `chrome.downloads.download` API'si ile PNG, JPG, PDF ve ZIP dosyalarını kullanıcının indirme klasörüne kaydetmek için kullanılır.
- **scripting**: İçerik betiğini (content script) dinamik olarak enjekte etmek için gereklidir. `chrome.scripting.executeScript` API'si ile sayfa kaydırma ve alan seçimi işlevlerini aktif sekmeye yüklemek için kullanılır.
- **storage**: Dosya biçimini, indirme seçeneklerini, düzenleyici tercihini ve alan seçim biçimini cihazda saklar.
- **offscreen**: PDF ve ZIP dosyalarını oluşturmak için görünmez bir uzantı belgesi açar. Dosya verileri bu belgeye ve geri dönüşte parçalar halinde aktarılır.

## İzin gerektirmeyen özellikler

- **commands**: Klavye kısayollarını tanımlar. Kısayola basmak, simgeye tıklamak gibi yalnızca o sekme için `activeTab` erişimi verir.
- **Düzenleyici**: Görüntüyü uzantının kendi IndexedDB alanından okur; 24 saati geçen kayıtlar silinir; geçici kayıtlar 24 adet ve 128 MiB ile sınırlıdır, hiçbir veri cihazdan çıkmaz. Panoya kopyalama yalnızca kullanıcının tıklamasıyla çalışır.
