# Üçüncü Taraf Bildirimleri

Bu uzantının kendi kodu [MIT](LICENSE) lisanslıdır. Aşağıdaki bileşenler kendi koşullarıyla
dağıtılır; bu lisanslar proje lisansıyla değiştirilmez.

| Bileşen | Sürüm | Lisans ve kaynak |
| --- | --- | --- |
| jsPDF | 4.2.1 | [MIT metni](licenses/jspdf.txt), [sürüm](https://github.com/parallax/jsPDF/tree/v4.2.1). Dağıtılan `lib/jspdf.umd.min.js` dosyasındaki katkı ve lisans başlıkları da korunur. |
| JSZip | 3.10.1 | Çift lisanslıdır; bu dağıtım [MIT seçeneğini](licenses/jszip.txt) kullanır. [Sürüm](https://github.com/Stuk/jszip/tree/v3.10.1). |
| Manrope | — | [SIL Open Font License 1.1](fonts/OFL.txt), [Google Fonts kaynak dosyaları](https://github.com/google/fonts/tree/main/ofl/manrope). |

## JavaScript paketlerine gömülü bileşenler

Lisans metinleri ilgili sürümlerin kendi kaynaklarından alınmıştır. jsPDF ve JSZip
dosyaları değiştirilmemiştir.

| Bileşen | Paket | Lisans metni |
| --- | --- | --- |
| Babel helpers 7.28.3 | jsPDF | [MIT](licenses/babel-helpers.txt) |
| fast-png 6.4.0 | jsPDF | [MIT](licenses/fast-png.txt) |
| fflate 0.8.1 | jsPDF | [MIT](licenses/fflate.txt) |
| iobuffer 5.4.0 | jsPDF | [MIT](licenses/iobuffer.txt) |
| pako 2.1.0 / 1.0.5 | jsPDF / JSZip | [MIT](licenses/pako.txt), [zlib bildirimi](licenses/pako-zlib.txt) |
| lie 3.3.0 | JSZip | [MIT](licenses/lie.txt) |
| immediate 3.0.6 | JSZip | [MIT](licenses/immediate.txt) |
| setimmediate 1.0.5 | JSZip | [MIT](licenses/setimmediate.txt) |

## Geliştirme bağımlılıkları (dağıtıma girmez)

Jest, jest-environment-jsdom, fast-check ve Playwright yalnızca geliştirme/test içindir.
Kendi lisansları (sırasıyla MIT, MIT, MIT, Apache-2.0) geçerlidir.
