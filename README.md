# Ekran Görüntüsü Aracı (Chrome Uzantısı)

![Ekran Görüntüsü Aracı: uzantı paneli](docs/kapak.webp)

Tam sayfa, dikdörtgen alan veya serbest çizimle ekran görüntüsü yakalayan Türkçe Chrome uzantısı.
PNG ve PDF birlikte seçilebilir; tam sayfa parçaları ZIP olarak saklanabilir.
Tüm işlemler tarayıcıda yerel olarak yapılır; hiçbir veri hiçbir sunucuya gönderilmez.

## Özellikler

- **Tam sayfa yakalama:** sayfayı kaydırarak parça parça yakalar, yapışkan başlıkları tekrar etmeden birleştirir.
- **Alan seçimi:** dikdörtgen veya serbest çizim modu.
- **Çıktı biçimleri:** PNG ve/veya PDF; tam sayfa parçaları ayrı ayrı ZIP içinde.
- **Yerel kütüphaneler:** jsPDF, JSZip ve Manrope yazı tipi paket içinde gelir; çalışma sırasında
  harici ağ isteği yapılmaz.
- **Kısayollar:** panel açıkken `Ctrl+S` tam sayfa yakalar, `Escape` alan seçimini iptal eder.
- Kısıtlı URL'lerde (Chrome dahili sayfaları, uzantı mağazası) yakalama yapılamaz.

## Kurulum

### Chrome Web Store'dan / sürüm paketinden

Releases bölümündeki `ekran-goruntusu-araci-1.8.0.zip` dosyasını indirip bir klasöre çıkarın:

1. `chrome://extensions` adresini açın.
2. Sağ üstten **Geliştirici modu**nu açın.
3. **Paketlenmemiş öğe yükle** ile çıkarılan klasörü seçin.

### Kaynaktan

Chrome 116 veya üzeri gerekir. Depoyu indirip `chrome://extensions` sayfasında aynı adımlarla
klasörü yükleyin. Kod değişikliğinden sonra uzantıyı aynı sayfadan yenileyin.

## Geliştirme

```sh
npm ci
npm run check
npm test -- --runInBand
npm run preview
```

- `npm run preview` → http://127.0.0.1:4174 adresinde gerçek panel dosyalarını Chrome API
  simülasyonuyla açan bir önizleme sunar (indirme yapmaz, sekme yakalamaz).
- `npm run check:popup` → gerçek Chrome açılır penceresini Playwright ile kontrol eder
  (önce `npx playwright install chromium` gerekir).
- `npm run vendor` → jsPDF bağımlılığı güncellendiğinde `lib/` kopyasını yeniler.

Dağıtıma giren dosyalar: `manifest.json`, `_locales/`, `background/`, `content/`, `offscreen/`,
`popup/`, `icons/`, `fonts/` ve `lib/`. Testler, `tools/` ve `node_modules/` dağıtıma dahil değildir.

## İzinler

Her iznin gerekçesi [PERMISSIONS.md](PERMISSIONS.md) dosyasında açıklanmıştır:
`activeTab`, `downloads`, `scripting`, `storage`, `offscreen`.

## Lisans

MIT — ayrıntılar için [LICENSE](LICENSE) dosyasına bakın.
Üçüncü taraf bileşenler: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Dağıtım paketi

Windows üzerinde `npm ci` ardından `./tools/package.ps1` çalıştırın. Betik, uzantıyı doğrular ve lisans metinleriyle birlikte `dist` altında ZIP oluşturur. Test dosyalarını pakete eklemez.
