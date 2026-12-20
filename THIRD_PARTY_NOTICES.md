# Üçüncü Taraf Bildirimleri

Bu uzantı aşağıdaki açık kaynak bileşenleri paket içinde dağıtır. Lisans metinleri ilgili dosyaların
başında veya yanında yer alır.

| Bileşen | Sürüm | Lisans | Konum |
| --- | --- | --- | --- |
| jsPDF | 4.2.1 | MIT | `lib/jspdf.umd.min.js` (başlık yorumu) — https://github.com/MrRio/jsPDF |
| JSZip | 3.10.1 | MIT / GPLv3 (çift lisans; MIT seçilmiştir) | `lib/JSZip-LICENSE.txt` — https://github.com/Stuk/jszip |
| pako (JSZip içinde) | 1.x | MIT | `lib/pako-LICENSE.txt` — https://github.com/nodeca/pako |
| Manrope yazı tipi | — | SIL Open Font License 1.1 | `fonts/OFL.txt` — https://github.com/sharanda/manrope |

## Geliştirme bağımlılıkları (dağıtıma girmez)

Jest, jest-environment-jsdom, fast-check ve Playwright yalnızca geliştirme/test içindir ve dağıtılan
pakete dahil edilmez. Kendi lisansları (sırasıyla MIT, MIT, MIT, Apache-2.0) geçerlidir.
