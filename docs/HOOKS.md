# Claude Code Canlı Hook Kurulumu

## Ne yapar?

Atölye normalde Claude Code oturum dosyalarını 2 saniyede bir okuyarak durumu tahmin eder. Bu hook yapılandırması eklendiğinde Claude Code her oturum, araç kullanımı, bildirim ve bitiş olayında olayın JSON verisini doğrudan yerel toplayıcıya (`http://127.0.0.1:4321/api/hook`) gönderir. Böylece araç çalışma durumu, onay bekleme uyarısı ve yeni açılan oturumlar beklemeden ekrana yansır.

Betik (`scripts/atolye-hook.sh`) en fazla 1 saniye zaman aşımıyla çalışır, çıktı üretmez ve Atölye toplayıcısı kapalı olsa bile her zaman `0` koduyla çıkar; Claude Code oturumlarını yavaşlatmaz veya kesintiye uğratmaz.

## Kurulum

Aşağıdaki `/TAM/YOL/atolye` yerine projeyi indirdiğiniz klasörün tam yolunu yazın.

`~/.claude/settings.json` dosyasındaki `"hooks"` alanına aşağıdaki bölümü ekleyin (mevcut başka hook'larınız varsa ilgili olay dizilerine ekleyin):

```json
{
  "hooks": {
    "SessionStart": [
      {
        "matcher": "",
        "hooks": [
          {
            "type": "command",
            "command": "/TAM/YOL/atolye/scripts/atolye-hook.sh"
          }
        ]
      }
    ],
    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "/TAM/YOL/atolye/scripts/atolye-hook.sh"
          }
        ]
      }
    ],
    "PreToolUse": [
      {
        "matcher": "*",
        "hooks": [
          {
            "type": "command",
            "command": "/TAM/YOL/atolye/scripts/atolye-hook.sh"
          }
        ]
      }
    ],
    "PostToolUse": [
      {
        "matcher": "*",
        "hooks": [
          {
            "type": "command",
            "command": "/TAM/YOL/atolye/scripts/atolye-hook.sh"
          }
        ]
      }
    ],
    "Notification": [
      {
        "matcher": "",
        "hooks": [
          {
            "type": "command",
            "command": "/TAM/YOL/atolye/scripts/atolye-hook.sh"
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "/TAM/YOL/atolye/scripts/atolye-hook.sh"
          }
        ]
      }
    ],
    "SubagentStop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "/TAM/YOL/atolye/scripts/atolye-hook.sh"
          }
        ]
      }
    ],
    "SessionEnd": [
      {
        "matcher": "",
        "hooks": [
          {
            "type": "command",
            "command": "/TAM/YOL/atolye/scripts/atolye-hook.sh"
          }
        ]
      }
    ]
  }
}
```

## Kaldırma

`~/.claude/settings.json` dosyasını açıp `"hooks"` altından `/TAM/YOL/atolye/scripts/atolye-hook.sh` komutunu içeren kayıtları silmeniz yeterlidir. Başka hook'unuz yoksa `"hooks"` alanının tamamını kaldırabilirsiniz.

## Bildirimler

Toplayıcı çalışırken tarayıcı açık olmasa bile yerel macOS bildirimleri gönderir. Claude masaüstü uygulaması kendi bildirimlerini gönderdiği için çift bildirim oluşmaması adına oturumun kaynağı (terminal `cli` / masaüstü) oturum kaydından okunur:

- **Onay bekliyor:** Terminal (`cli`) oturumlarında hemen (`Onay bekliyor`) ve 3 dakika boyunca hâlâ bekleniyorsa bir kez hatırlatma (`3 dakikadır onay bekliyor`) gider. Masaüstü veya kaynağı bilinmeyen oturumlarda yalnızca 3 dakika sonunda hatırlatma gider.
- **Tur bitti:** Yalnızca terminal (`cli`) oturumlarında, son kullanıcı mesajından (`UserPromptSubmit`) bu yana en az 2 dakika geçmişse bildirim gider (`İşini bitirdi (N dk)`).
- **Neon (`agy`):** En az 60 saniye çalıştığı görülen bir `agy` süreci bittiğinde bildirim gider (`Neon işini bitirdi (N dk)` veya aynı anda birden fazla bittiyse `N Neon işini bitirdi`).

### Kapatma / açma

Bildirimler varsayılan olarak açıktır ve tercih proje kökündeki `.atolye/settings.json` dosyasında saklanır. Mac uygulaması kendi tercihini `~/Library/Application Support/Atolye/settings.json` dosyasında tutar ve bildirimleri kendi adıyla gösterir. Kapatmak veya yeniden açmak için:

- Atölye üst çubuğundaki `bildirim: açık` / `bildirim: kapalı` düğmesini kullanabilirsiniz.
- Veya yerel API'ye istek gönderebilirsiniz:
  ```bash
  curl -X POST http://127.0.0.1:4321/api/notifications \
    -H 'Content-Type: application/json' \
    -d '{"enabled":false}'
  ```
