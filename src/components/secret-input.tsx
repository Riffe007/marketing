import type { ComponentProps } from "react";

/**
 * A box for a key or secret. It hides what is typed but is not a password box, because browsers
 * and password managers fill those with the person's own hub email and password.
 */
export function SecretInput({ className = "", ...props }: Omit<ComponentProps<"input">, "type" | "autoComplete">) {
  return (
    <input
      {...props}
      type="text"
      autoComplete="off"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      data-1p-ignore
      data-lpignore="true"
      data-bwignore
      className={`input secret-input ${className}`}
    />
  );
}
