# İzin Gerekçeleri (Permission Justifications)

Bu belge, manifest.json dosyasında tanımlanan her iznin neden gerekli olduğunu açıklar.

## permissions

- **activeTab**: Kullanıcı uzantı simgesine tıkladığında aktif sekmeye erişim sağlar. `chrome.tabs.captureVisibleTab` API'si ile ekran görüntüsü yakalamak için gereklidir.
- **downloads**: Dosya indirme işlemleri için gereklidir. `chrome.downloads.download` API'si ile PNG ve PDF dosyalarını kullanıcının indirme klasörüne kaydetmek için kullanılır.
- **scripting**: İçerik betiğini (content script) dinamik olarak enjekte etmek için gereklidir. `chrome.scripting.executeScript` API'si ile sayfa kaydırma ve alan seçimi işlevlerini aktif sekmeye yüklemek için kullanılır.
- **storage**: Dosya biçimini, indirme seçeneklerini ve alan seçim biçimini cihazda saklar.
- **offscreen**: PDF ve ZIP dosyalarını oluşturmak için görünmez bir uzantı belgesi açar. Dosya verileri bu belgeye ve geri dönüşte parçalar halinde aktarılır.
