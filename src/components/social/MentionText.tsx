import { Link } from "react-router-dom";
import { Fragment } from "react";

const MENTION_SPLIT_REGEX = /(@[a-z0-9](?:[a-z0-9._]{1,28})[a-z0-9]\b)/gi;

/** Renders plain text, turning any @username tokens into profile links. */
export function MentionText({ text, className }: { text: string; className?: string }) {
  const parts = text.split(MENTION_SPLIT_REGEX);
  return (
    <span className={className}>
      {parts.map((part, i) => {
        if (part.startsWith("@") && part.length > 1) {
          const username = part.slice(1).toLowerCase();
          return (
            <Link
              key={i}
              to={`/dashboard/u/${username}`}
              className="text-primary hover:underline font-medium"
              onClick={(e) => e.stopPropagation()}
            >
              {part}
            </Link>
          );
        }
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </span>
  );
}
