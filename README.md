# Ekran Görüntüsü Aracı (Chrome Uzantısı)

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

### Sürüm ZIP'ini oluşturma

`python tools/package-extension.py` komutu (Windows'ta alternatif: `py -3 tools/package-extension.py`)
Python 3 ile `dist/ekran-goruntusu-araci-<sürüm>.zip` dosyasını oluşturur. Bu adım ek bağımlılık
gerektirmez. GitHub'ın otomatik kaynak arşivi yerine bu ZIP'i sürüm dosyası olarak kullanın.

Paket yalnızca çalışma dosyalarını ve `LICENSE`, `THIRD_PARTY_NOTICES.md`, `PERMISSIONS.md`,
`licenses/` ve `fonts/OFL.txt` bildirimlerini içerir. Testler, `tools/` ve `node_modules/`
paketlenmez. Çalışma dosyaları veya gömülü kütüphaneler değiştiğinde paket listesini ve lisans
dosyalarını da güncelleyin.

## İzinler

Her iznin gerekçesi [PERMISSIONS.md](PERMISSIONS.md) dosyasında açıklanmıştır:
`activeTab`, `downloads`, `scripting`, `storage`, `offscreen`.

## Lisans

MIT — ayrıntılar için [LICENSE](LICENSE) dosyasına bakın.
Üçüncü taraf bileşenler: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
