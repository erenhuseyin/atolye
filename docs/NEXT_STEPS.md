# Durum ve sıradaki adımlar

- Oda v5: karşıdan bakılan uzun dükkân (`src/web/game/room.ts`, taslak `art/taslak-v5.png`).
- v5 görselleri (bekleme pozları, pimapen, yan klima) yerinde: `art/raw/`. Görsel değişirse `npx tsx scripts/key-sprites.ts` çalıştır.
- Günlük kullanım: `/Applications/Atölye.app` (kaynak `mac/main.swift`). Kod değişince `npm run app` derler, açık olanı kapatır ve yenisini kurar. Node.js kurulu olmalı.
- Geliştirme: önce uygulamadan çık (4321 portu onda), sonra `npm run dev`, sayfa http://127.0.0.1:5173/ ya da http://127.0.0.1:5173/?demo=1. `npm run dev` çalışırken açılan uygulama ona bağlanır.
- Bildirimler: `src/collector/notify.ts`, kurallar `docs/HOOKS.md` sonunda. Uygulamadan açılan oturumlarda yalnızca 3 dk hatırlatması var, çünkü Claude uygulaması kendi bildirimini gönderiyor.
- Gün sonu defteri: ortacının masasındaki deftere tıkla, üstteki `defter` düğmesi ya da D tuşu. Veri `src/collector/day.ts` (oturum kayıtlarından; gün 05:00'te döner, 15 dakikaya kadar aralar çalışma sayılır), sayfa `src/web/ledger.ts`.
- Uygulama penceresinde 60 kare/sn ölçüldü (24 Aralık 2026).
