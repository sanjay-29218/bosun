import type { ReactNode } from "react";

import { Label } from "../ui/label";

/** A labeled block of a bot or role editor. */
export function EditorField({
  label,
  htmlFor,
  accessory,
  description,
  children,
}: {
  readonly label: string;
  readonly htmlFor?: string;
  /** Beside the label, such as a reset and where the value comes from. */
  readonly accessory?: ReactNode;
  readonly description?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    // A grid, so an inline control (the model picker) still sits under its label.
    <div className="grid gap-2">
      {accessory ? (
        <div className="flex min-h-5 items-center gap-1.5">
          <Label {...(htmlFor ? { htmlFor } : {})}>{label}</Label>
          {accessory}
        </div>
      ) : (
        <Label {...(htmlFor ? { htmlFor } : {})}>{label}</Label>
      )}
      {description ? <p className="-mt-1 text-xs text-muted-foreground">{description}</p> : null}
      {children}
    </div>
  );
}
