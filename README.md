# Ekran Görüntüsü Aracı

Tam sayfa, görünen alan, dikdörtgen alan veya serbest çizimle ekran görüntüsü yakalayan ve düzenleyen Türkçe Chrome uzantısı. PNG, JPG ve PDF birlikte seçilebilir; tam sayfa parçaları ZIP olarak saklanabilir.

## Panel

Panel açılınca bulunduğun sayfanın görüntüsü kesim matına yerleşir. Komutların üzerinde gezinirken sarı çerçeve çıktıya girecek bölümü, alttaki satır dosyanın piksel ölçüsünü gösterir; tıklayınca yakalama başlar. Tam sayfa yakalanırken şerit gelen ekranlarla dolar. Önizleme yalnızca panelde kullanılır, saklanmaz.

## Chrome'da çalıştırma

Chrome 116 veya üzeri gerekir. `chrome://extensions` sayfasında geliştirici modunu açıp **Paketlenmemiş öğe yükle** ile bu klasörü seçin. Bir web sayfasında uzantının simgesini açın. Kod değişikliklerinden sonra uzantıyı aynı sayfadan yeniden yükleyin.

Panel açılmadan da kullanılabilen kısayollar:

| Kısayol | İşlem |
| --- | --- |
| `Alt+Shift+S` | Tam sayfayı yakala |
| `Alt+Shift+G` | Görünen alanı yakala |
| `Alt+Shift+E` | Bir alan seç |

Kısayollar panelde kayıtlı ayarları kullanır ve `chrome://extensions/shortcuts` sayfasından değiştirilebilir. Panel kapalıyken ilerleme ve sonuç uzantı simgesinde görünür: yüzde, `✓` veya `!` (ayrıntı için simgenin üzerine gelin ya da paneli açın).

Panel açıkken `Ctrl+S` sarı satırdaki komutu çalıştırır; komutlar arasında yukarı ve aşağı oklarla gezilir. `Escape` alan seçimini iptal eder. Durdurma düğmesi o ana kadar yakalanan bölümleri kaydeder. Chrome'un dahili sayfalarında ve uzantı mağazasında yakalama desteklenmez.

Tam sayfa yakalamada sabit öğeler ilk karede korunur; sonraki karelerde tekrar etmez. Yapışkan header ve bölüm başlıkları sayfanın doğal akışında kaydedilir. İşlem bittiğinde sayfanın özgün konumlandırması geri yüklenir.

Kaydırdıkça uzayan sayfalar yeni sonuna kadar izlenir. Sonsuz akışlarda uzama, başlangıç yüksekliği kadar (en az 10 ekran) sınırlıdır; bir yakalama en fazla 50 ekrandır. Birleşik görüntü, piksel ve bellek sınırlarına göre numaralı parçalara bölünür; toplam iş sınırı aşılırsa elde edilen güvenli kareler kaydedilir. Yakalama sırasında başka sekmeye veya pencereye geçilirse, yanlış sekmenin görüntüsünü kaydetmemek için yakalama iptal edilir.

Web posta ve sohbet gibi sayfanın değil içindeki bir panelin kaydığı sitelerde en büyük kayan panel bulunur ve yalnızca onun içeriği baştan sona kaydedilir; kenar çubukları ve panelin üstünde duran düğmeler çıktıya girmez. Sohbetlerde o an yüklü olan mesajlar kaydedilir. Başka bir siteden gömülen çerçevelerin (iframe) içi kaydırılmaz.

## Düzenleyici

**Düzenleyicide aç** seçiliyken birleştirilmiş görüntü indirilmez, yeni sekmede açılır. Kırpma, ok, çerçeve, kalem, metin, vurgulama, mozaik ve karartma araçları vardır; sonuç panoya kopyalanabilir veya PNG, JPG ya da PDF olarak indirilebilir. Parola gibi gizli bilgiler için mozaik yerine **Karart** kullanın.

Görüntü yalnızca bu cihazda, uzantının IndexedDB alanında tutulur. 24 saati geçen kayıtlar bir sonraki düzenleyici açılışında veya Chrome başlangıcında silinir. En fazla 24 geçici kayıt ve toplam 128 MiB saklanır.

## Geliştirme

```sh
npm ci
npm run check
npm test -- --runInBand
npm run preview
```

Önizleme adresi: http://127.0.0.1:4174. Gerçek panel dosyalarını kullanır; Chrome API'leri açıkça etiketlenmiş bir simülasyondur. Bu önizleme dosya indirmez, sekme yakalamaz. Gerçek kullanım için uzantıyı Chrome'a yükleyin.

`npm run check:capture` uzantıyı gerçek Chromium'da çalıştırır; tam sayfa, kayan panel, görünen alan, alan seçimi, düzenleyici, sekme değişimi ve çok uzun sayfa çıktılarını piksel düzeyinde denetler. Otomasyon simgeye tıklayamadığı için yalnızca geçici test kopyasına `<all_urls>` izni eklenir; uzantının kendisi bu izni istemez.

Panelin gerçek Chrome açılır penceresini kontrol etmek için:

```sh
npx playwright install chromium
npm run check:popup
```

Bu kontrol geçici, izole bir Chromium profiline uzantıyı yükler ve `chrome.action.openPopup()` ile açar. Pencere boyutunu zorlamadan genişliği, tek satırlık başlığı, yatay taşmayı ve ekran dışında kalan kontrolleri ölçer. Ekran görüntüsü ve ölçümler proje kökündeki `dist/test-artifacts/popup-real.*` dosyalarına yazılır. Var olan uyumlu Chromium için `PLAYWRIGHT_CHROMIUM_EXECUTABLE` ortam değişkeni kullanılabilir.

`/tools/fixtures/header-capture.html`, gerçek içerik betiğini 116px yapışkan header, sabit öğe ve aşağıdaki yapışkan bölüm başlığıyla kontrol eder. Bu kontrol sayfası dağıtıma dahil edilmez.

Panelin yazı tipi ve kütüphaneleri yereldir; çalışma sırasında harici yazı tipi isteği yapılmaz. jsPDF ve JSZip lisansları kendi dosyalarının başındadır.

jsPDF bağımlılığını güncelledikten sonra `npm run vendor` çalıştırın. `npm run check`, paketlenen kopyanın kurulu sürümle aynı olduğunu da doğrular. Dağıtım için gerekenler `manifest.json`, `_locales`, `background`, `content`, `offscreen`, `popup`, `editor`, `icons`, `fonts` ve `lib` klasörleridir; testler, `tools` ve `node_modules` dağıtıma dahil edilmez.

Test araçlarının eski `argparse`/`sprintf-js` bağımlılık zincirini kaldırmak için yalnızca `@istanbuljs/load-nyc-config` altında `js-yaml` 5.5.0 kullanılır. Bu yükleyicinin kullandığı `.load()` arayüzü ve tüm testler doğrulanmıştır. Bağımlılıklar güncellenirken bu override yeniden değerlendirilmelidir.

## Üçüncü taraf

- National Park yazı tipi: SIL Open Font License, [fonts/OFL.txt](fonts/OFL.txt)
- Phosphor ikonları: MIT, [icons/PHOSPHOR-LICENSE.txt](icons/PHOSPHOR-LICENSE.txt)
- jsPDF ve JSZip: `lib/` içinde yerel
