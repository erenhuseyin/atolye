# Atölye: tasarım notu (v2, 2026-12-22)

Bilgisayardaki AI ajanlarının hangi projede ne yaptığını 2D oyun gibi gösteren yerel bir uygulama.

## Tema: modern konfeksiyon atölyesi (mont / kaban)

Dikdörtgen, **dikey** bir oda. Uzun kenarlar solda ve sağda, kısa kenarlar üstte ve altta. Yukarıdan 3/4 açı, pixel-art.

```
        ┌──────────── üst kısa duvar (makineciler buraya bakar) ───────────┐
 ÜTÜ    │  ütü     ║ KALİTE KONTROL  ║  ORTACI MASASI  ║   ▭▭ makine + makineci │ MAKİNE
 (sol   │  ütü     ║ kontrolcü       ║  biriken işler, ║   ▭▭ makine + makineci │ SIRASI
 duvar) │  ütü     ║ + makastar      ║  desteler       ║   ▭▭ makine + makineci │ (sağ
        │          ║                 ║                 ║   ▭▭ ...               │ duvar)
        └──── alt duvar: biten montların asıldığı askı rayı ───────────────────┘
```

Soldan sağa sütunlar:

1. **Ütü:** Sol duvar boyunca ütü masaları.
2. **Kalite kontrol masası:** Uzun, dikey bir masa. Başında kontrolcü ve makastar (iplik temizleme) çalışır.
3. **Ortacı masası:** Uzun, dikey bir masa, makinecilere yakın olan bu. Üstünde biriken işler (kesilmiş parça desteleri) durur. Ortacı burada çalışır.
4. **Makine sırası:** Sağ duvarda beyaz masalar, üstlerinde modern beyaz endüstriyel düz makineler (Brother tarzı, logosuz). Masalar duvara **dik**. Makineciler sınıftaki gibi arka arkaya oturur ve hepsinin yüzü üst kısa duvara dönüktür.

Alt duvarda bir askı rayı var. Bugün iş görmüş ama şu an boşta olan projeler, kendi kumaş renginde bir mont olarak burada asılıdır.

## Ajanlar nasıl görünür

- **Her oturum ya da yardımcı ajan bir işçidir.** Her işçinin sağ sırada kendi makinesi vardır (yer sabit, `localStorage`). İşçi o an yaptığı işe göre atölyede yürüyüp başka bir istasyona gider:

| Ne yapıyor | Nereye gider, ne yapar |
|---|---|
| Kod yazıyor (Edit / Write) | Kendi makinesinde oturup diker |
| Okuyor, düşünüyor, iş dağıtıyor | Ortacı masasında destelere ve kalıba bakar |
| Test / typecheck koşuyor (Bash: test, vitest, jest, tsc, typecheck) | Kalite kontrol masasında montu kaldırıp inceler |
| Lint / format (Bash: lint, eslint, prettier, format) | Kalite kontrol masasında makastar olarak iplik temizler |
| Commit / push / build (Bash: git commit, git push, build, eas) | Soldaki ütüde ütüler |
| Diğer Bash komutları | Kendi makinesinde |
| Onay bekliyor | Olduğu yerde elini kaldırır, başında "!" balonu |
| Tur bitti, cevabını bekliyor | Kendi makinesinde oturur, başında "…" balonu |
| Boşta | İşçi yoktur, sandalye boştur |

- **Orkestrasyon:** Ana oturumun kendi yeri ortacı masasıdır (şef / ortacı). Alt ajanlar ve Neon makinelere oturur. Ortacı masasındaki deste sayısı, o projede çalışan yardımcıların sayısıdır.
- **Proje rengi:** Her projenin sabit bir kumaş rengi vardır. Makinedeki parça, desteler ve askıdaki mont bu renktedir. Makinenin üstünde proje adı yazar.
- **Model rengi:** İşçinin ayaklarının altında renkli bir oval: Claude turuncu, Gemini / Neon mavi, GPT / Codex yeşil.
- **Uzun süredir dokunulmamış projeler** sahnede görünmez, yalnızca liste sayfasında (`/list.html`) kalır.
- **Etkileşim:** İşçiye tıklayınca oturum ayrıntıları, makineye ya da monta tıklayınca projenin oturumları açılır.

## v3 eki (2026-12-22): makine düzeni, iş akışı, molalar

**Görünüş:** Tüm görseller düz önden ve biraz yukarıdan çizilir (klasik 16-bit RPG açısı). Simetriktir. Çapraz ya da izometrik çizim kullanılmaz.

**Makine istasyonu** (sağ duvarda, satır satır, bize göre soldan sağa):

```
[küçük yan masa: gelen işler] [makine masası, makineci arkasında oturur, yüzü bize dönük] [duvar boyunca uzanan masa: biten işler] | sağ duvar
```

- **Duvar boyunca masa:** Sağ duvar boyunca kesintisiz uzanan tek bir masa.
- **Küçük yan masalar:** Her makinenin solunda bir tane. Koridoru kapatmaz.

**İş akışı:**

1. **İş teslimi:** Ortacı orkestratördür. Bir alt ajan başlatıldığında ortacı, üst üste dizilmiş kaban parçalarından bir desteyi (en fazla 10 parça) alır. Yürüyerek o makinecinin sol masasına bırakır.
   - Orkestratörü olmayan tek oturumlarda işi sen getirirsin: kullanıcı mesajı gönderildiğinde "ortacı (sen)" adlı bir NPC desteyi getirir.
2. **Dikiş:** Makineci her çalışma adımında (yeni araç çağrısı) sol masadan bir parça alır, diker ve sağ masaya dizer.
3. **Teslim:** İşi bitince (tur biter ya da alt ajan biter) sağdaki desteyi kaldırır, ortacı masasına götürüp bırakır ve yerine döner.

**Molalar:** Tur bitmiş ve cevap bekleyen ya da bugün çalışmış ama boşta olan işçi, son işinden sonraki 30 dakika boyunca molada dolaşır:
- tuvalete gider (kapıdan girip kaybolur, sonra döner)
- kapı önünde sigara yakar
- mola köşesinde gazete okur
- çay içer

30 dakikadan sonra atölyeden çıkar. Ekranda görünmez, montu askıda kalır.

**Ürün:** Yakalı ceket tarzı montlar ve kabanlar. Şişme mont yok.

Test, lint ve commit sırasında kalite kontrol, makastar ve ütüye gitme kuralı v2'deki gibi devam eder.

## v4 eki (2026-12-23): görünüş, tavan, adamlar

- **Açı:** Kamera tam karşıda ve yüksekte. Eşyanın ön yüzü ve üstü görünür, yan yüzleri görünmez. Kenarlar tam yatay ya da tam dikeydir.
- **Masalar:** Ortacı ve kalite kontrol masalarında makine yoktur, üstleri boştur (yalnızca iş desteleri ve montlar konur).
- **Sandalye:** Düz, dört ayaklı, tekerleksiz.
- **Tavan ve duvar:** Floresan lambalar, odayı enine geçen kirişler (üstlerinde saat ve takvim), ütücülerin üstündeki duvarda klimalar. Kiriş ve lambalar işçileri kapatmamalı.
- **Adamlar:** Orta yaşlı, kalın chevron bıyıklı, polo yaka çizgili tişörtlü ya da kareli gömlekli. Önlük ve yelek yok. Bazıları kel, bazıları kirli sakallı, bazılarının ensesinde mendil var.
- **Poz tabloları:** 4 usta + 1 ortacı, her biri için `*-walk.png` ve `*-work.png` (4 sütun x 2 satır). Sıra: walk = ön yürüyüş 1-2, sağa yürüyüş 1-2, arkadan yürüyüş 1-2, el kaldırma, deste taşıma; work = dikiş (ortacıda: elinde dosya), ayakta, mont inceleme, iplik temizleme, ütü, sigara, gazete, çay. Sola yürüyüş, sağa yürüyüşün aynalanmışıdır.
- Kod bu tabloları, kirişleri, lambaları ve klimaları henüz bilmiyor. Görseller gelince Neon'a görev olarak verilecek.

## v5 eki (2026-12-23): uzun dükkan, tek nokta perspektif, herkes içeride

v5 kararları önceki sürümlerde çelişen maddelerin önüne geçer.

### Oda ve tek projeksiyon (`src/web/game/room.ts`)
- **Görünüş:** Uzun bir konfeksiyon atölyesi önden görülür: tavan (3 enine kiriş, sütunsuz, aralarında 3 sıra floresan panel), arka duvar (üstte tek parça geniş PVC pencere bandı, altta krem duvar ve gri süpürgelik, küçük duvar saati ve takvim), iki yan duvar (solda ütülerin üstünde perspektif klimalar) ve perspektif döşeme çizgileri.
- **Projeksiyon:** Zemin koordinatları `u ∈ [-1, 1]` (sol duvardan sağ duvara) ve ekran `y ∈ [330, 1040]` (arka kenardan ön kenara). `half(y)` doğrusal, `X(u, y) = cx + u * half(y)`, `scale(y) = half(y) / frontHalfW`. Yükseklik sabit (`H = 1040`), genişlik pencere en-boy oranına göre `1.35..2.0` arasında esner. Tüm eşya, adamlar (`scale(y) * 1.28`), gölgeler, etiketler ve yürüme yolları bu projeksiyonu kullanır ve zemin `y`'sine göre derinlik sıralanır.
- **Kaldırılanlar:** Alt duvar şeridi, alt askı rayı, WC, çıkış kapısı, sütunlar, eski taban/duvar/kiriş/floresan sprite'ları ve büyük siyah bölüm tabelaları.
- **Arka duvar yerleşimi:** Sol arkada çay köşesi (`tea-corner`), çay köşesi ile makineler arasında arka duvara dayalı kısa askı rayı. Bölüm isimleri masa ön kenarında ya da zeminde küçük, sakin yazılarla yer alır.

### Masalar ve istasyonlar
- Tüm masalar tek bir perspektif kutu fonksiyonuyla çizilir (üst yüzey, ön kenar, ön panel, gri ayaklar, yumuşak gölge; uzun masalarda oda merkezine bakan iç yan yüz).
- **Orta masalar:** İki uzun beyaz masa — kalite kontrol (solda) ve ortacı (sağda). Üstleri sade.
- **Sağ makine sırası:** Arka arkaya en az 10, en fazla 14 makine sırası (sayı arttıkça aralık sıklaşır). Her sırada soldan sağa birbirine bitişik: küçük açık kahverengi gelen iş masası, beyaz makine masası (üstünde `machine-table` sprite'ının üst kısmı) ve sağ duvar boyunca tüm makine masalarına bitişik kesintisiz beyaz duvar masası. Makineci masanın arkasında bize dönük oturur; boş koltukta sandalye arkalığı görünür. Proje adı duvar masasının o sıraya denk gelen sağ kısmında, derinlikle ölçekli (en az 11 CSS px) yazılır.
- **Sol ütü sırası:** Sol duvara paralel (uzun kenarı derinlikte) 4 açık mavi ütü masası. Ütücü duvarla masa arasında durur, sağa masaya dönük ütüler.

### Odadaki insanlar ve iş akışı
- **Kıyafetler iş, adamlar oturumdur:** Son 72 saat içinde etkinliği olan tüm oturumlar odada adamdır (en fazla 26 kişi, en yeniden başlayarak; fazlası ön kenarda `"+N oturum daha"`). `SessionEnd` hook'u gelen oturum ön kenardan çıkar. `stored` projeler gösterilmez.
- **Çalışanlar:** Makinelerde oturur ya da komuta göre kalite kontrol / makastar / ütü istasyonlarına gider. Onay bekleyen elini kaldırır (kırmızı `!` balonu). Kullanıcıyı 30 dakikadan az bekleyen kendi makinesinde kalır (`…` balonu).
- **Boşta olanlar (loiter):** Koridorlarda küçük, gevşek gruplar halinde durur; birbirinin, masaların veya etiketlerin üstüne binmez. Arada başka noktaya yürür, sohbet eder, sigara içer veya masalardaki işlere bakar. Ayaklarının altında kısa proje adı yazar; hover tam proje + başlık gösterir, tık paneli açar.
- **Çay ve gazete masada:** Çay için arka soldaki çay köşesine yürüyüp bardağı alır, kendi makinesine (yoksa boş bir makineye, yoksa ayakta) dönüp oturarak içer. Gazete de makine masasında oturarak okunur. Çay köşesinde kimse oturmaz/beklemez. Tuvalet molası yoktur. Sigara koridorda ayakta içilir.
- **Orkestratör ve yardımcılar:** Aktif yardımcısı olan orkestratör iki uzun masanın ortasındaki koridorda dosyasıyla durur. Çalışan yardımcılar (alt ajanlar ve Neon/agy) orkestratöre gidip deste alır, makinesine taşır, bir süre (20–40 sn) diker, biten desteyi ortacı masasına bırakıp tekrar orkestratöre gider.
- **Biten yardımcılar:** Toplayıcı, biten `agy` süreçlerini ve biten alt ajanları 30 dakika boyunca bellekte `status: 'today', activity: 'idle'` olarak tutar; orkestratör yakınında biraz oyalanıp ön kenardan çıkarlar.
- **Askıdaki montlar:** Bugün turu bitmiş her oturum ve bugün bitmiş her yardımcı için proje renginde bir mont arka duvardaki kısa rayda asılır (en fazla 14, sonra `"+N"`). Sırf eski boşta oturumlar için mont asılmaz.
- **Giriş/çıkış:** Odanın ön kenarından yapılır.

### Opsiyonel yeni görseller (`art/raw/`)
- `pvc-window.png`, `ac-side.png`, `worker-a-idle.png` … `worker-d-idle.png`, `ortaci-idle.png` (4×2 poz tablosu: `ironSide1, ironSide2, armsFolded, handsBehind, stretching, chatting, wipingNeck, teaSeated`; `ortaci-idle` 0–1: `pointing, writing`). Varsa kullanılır, yoksa kod çizimi / yürüyüş-çalışma karesi ile sorunsuz çalışır.

## Stack

- **Toplayıcı:** Node 22 + TypeScript (tsx). Yerel HTTP + SSE, `127.0.0.1:4321`. Claude Code hook'ları `scripts/atolye-hook.sh` ile bağlı.
- **Ekran:** Vite + TypeScript + Phaser 4.
- **Görseller:** `art/raw/` → `npx tsx scripts/key-sprites.ts` → `public/sprites/` (magenta anahtar, manifest). Eski (v1, eski usül atölye) görseller `art/v1/` klasöründe.
