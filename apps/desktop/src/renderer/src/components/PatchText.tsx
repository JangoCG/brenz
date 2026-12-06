import { cn } from "~/lib/utils";

/** Unified diff with +/- line colors. Plain and fast: no syntax highlighting yet. */
export function PatchText({ patch, className }: { patch: string; className?: string }) {
  const lines = patch.replace(/\n$/, "").split("\n");
  return (
    <pre className={cn("overflow-auto py-1 font-mono text-xs leading-5", className)}>
      {lines.map((line, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: static text
          key={i}
          className={cn(
            "min-w-fit px-3 whitespace-pre",
            line.startsWith("+++") || line.startsWith("---")
              ? "text-muted-foreground"
              : line.startsWith("+")
                ? "bg-success/10 text-success"
                : line.startsWith("-")
                  ? "bg-destructive/10 text-destructive"
                  : line.startsWith("@@")
                    ? "text-info"
                    : "text-foreground/80",
          )}
        >
          {line || " "}
        </div>
      ))}
    </pre>
  );
}
