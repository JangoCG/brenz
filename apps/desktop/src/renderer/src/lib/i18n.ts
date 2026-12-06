/**
 * Stand-in for T3 Code's gt-react translation hook, so copied components keep
 * their call sites (gt`Text` and gt({ context })`Text`). English only for now.
 */
type Tag = (strings: TemplateStringsArray, ...values: unknown[]) => string;
const render: Tag = (strings, ...values) =>
  strings.reduce((out, s, i) => out + s + (i < values.length ? String(values[i]) : ""), "");

export function useGT() {
  function gt(strings: TemplateStringsArray, ...values: unknown[]): string;
  function gt(context: object): Tag;
  function gt(first: TemplateStringsArray | object, ...values: unknown[]): string | Tag {
    if (Array.isArray(first)) return render(first as unknown as TemplateStringsArray, ...values);
    return render;
  }
  return gt;
}
