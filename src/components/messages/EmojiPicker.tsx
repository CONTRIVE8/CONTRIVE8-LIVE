import { useState } from "react";
import { cn } from "@/lib/utils";

// A compact built-in picker (no extra dependency). Curated rather than
// exhaustive: enough to cover everyday messaging.
const CATEGORIES: { id: string; label: string; icon: string; emojis: string[] }[] = [
  {
    id: "smileys",
    label: "Smileys",
    icon: "😀",
    emojis: "😀 😃 😄 😁 😆 😅 😂 🤣 🥲 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😋 😛 😜 🤪 😝 🤗 🤔 🫡 🤐 😐 😑 😶 😏 😒 🙄 😬 😮‍💨 😴 🤤 😷 🤒 🤕 🥵 🥶 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 ☹️ 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬".split(" "),
  },
  {
    id: "gestures",
    label: "Gestures",
    icon: "👍",
    emojis: "👍 👎 👌 🤌 ✌️ 🤞 🫰 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 🖖 👋 🤝 🙏 ✍️ 💪 👏 🙌 🫶 👐 🤲 🫂".split(" "),
  },
  {
    id: "hearts",
    label: "Hearts",
    icon: "❤️",
    emojis: "❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💯 ✨ 🔥 ⭐ 🌟 💫 🎉 🎊".split(" "),
  },
  {
    id: "objects",
    label: "Objects",
    icon: "💡",
    emojis: "💡 📌 📎 📚 📝 💻 📱 🎧 🎯 🏆 🚀 💰 📈 📉 ✅ ❌ ⚠️ ❓ ❗ 💬 👀 🧠 🎓 🔔 🔒 🔑 ⏰ 📅 🎁 ☕ 🍕".split(" "),
  },
];

export function EmojiPicker({
  onSelect,
  className,
}: {
  onSelect: (emoji: string) => void;
  className?: string;
}) {
  const [active, setActive] = useState(CATEGORIES[0].id);
  const category = CATEGORIES.find((c) => c.id === active) ?? CATEGORIES[0];

  return (
    <div className={cn("w-72", className)}>
      <div className="flex items-center gap-1 border-b border-border pb-2 mb-2" role="tablist">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={active === c.id}
            aria-label={c.label}
            title={c.label}
            onClick={() => setActive(c.id)}
            className={cn(
              "flex-1 rounded-md py-1 text-lg transition-colors",
              active === c.id ? "bg-muted" : "hover:bg-muted/60",
            )}
          >
            {c.icon}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-8 gap-0.5 max-h-52 overflow-y-auto pr-1">
        {category.emojis.map((emoji) => (
          <button
            key={emoji}
            type="button"
            aria-label={emoji}
            onClick={() => onSelect(emoji)}
            className="h-8 w-8 rounded-md text-xl hover:bg-muted transition-colors"
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
}
