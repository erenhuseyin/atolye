# Atölye

Bilgisayarındaki AI ajanlarının hangi projede ne yaptığını 2D oyun gibi gösteren yerel bir Mac uygulaması. Her oturum, bir tekstil atölyesinde çalışan bir ustadır.

![Atölye, demo verisiyle](docs/atolye.jpg)

## Ne gösterir?

- **Kod yazan** usta makinesinde diker, **test koşan** kalite kontrole gider, **commit ya da build alan** ütüye geçer.
- **Onay bekleyen** oturumun başında "!" çıkar. İstersen macOS bildirimi de gelir.
- **İş dağıtan** oturum ortacıdır: alt ajanlarına deste deste iş verir.
- **Boşta kalanlar** ortada dolaşır, çay içer.
- Ustanın ayağındaki renk modeli gösterir: Claude turuncu, Gemini mavi, GPT yeşil.

### Gün sonu defteri

Ortacının masasındaki deftere tıkla ya da **D**'ye bas: o gün hangi projede ne kadar çalışıldığı, hangi commit'lerin atıldığı ve neyin onay beklediği tek sayfada.

![Gün sonu defteri, demo verisiyle](docs/defter.jpg)

## Verin nerede?

Bilgisayarında kalır. Atölye, Claude Code'un `~/.claude/projects` altındaki oturum kayıtlarını ve çalışan Antigravity (`agy`) süreçlerini okur, yalnızca `127.0.0.1` üzerinde çalışır ve hiçbir yere veri göndermez.

## Çalıştırma

macOS ve Node.js 22 gerekir.

```bash
npm install
```

```bash
npm run dev
```

Sonra http://127.0.0.1:5173/ adresini aç. Uydurma verilerle denemek için: http://127.0.0.1:5173/?demo=1

### Mac uygulaması olarak

Xcode komut satırı araçları da gerekir (`xcode-select --install`). Bu komut uygulamayı derler ve `/Applications/Atölye.app` olarak kurar:

```bash
npm run app
```

Durumların beklemeden görünmesi için Claude Code hook'larını da ekleyebilirsin: [docs/HOOKS.md](docs/HOOKS.md)

## Geliştirme

| Komut | Ne yapar |
|---|---|
| `npm test` | Testler |
| `npm run typecheck` | Tip kontrolü |
| `npm run build` | Web sayfasını derler |

- `src/collector`: oturum kayıtlarını okuyan yerel sunucu
- `src/web`: Phaser ile çizilen atölye
- `mac`: Swift ile yazılmış uygulama penceresi
- [docs/DESIGN.md](docs/DESIGN.md): tasarım notu
