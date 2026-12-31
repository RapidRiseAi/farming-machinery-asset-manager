/**
 * Put words into a translated sentence: `fill("Paid by {name}", { name: "Rivierplaas" })`.
 *
 * Every `{name}` in the text is filled, however often it stands there (`String.replace` fills only the first, which is
 * how "you can add vehicles up to {n} at no extra cost" reached a customer), and a `$` in the words stays a `$`.
 */
export function fill(text: string, words: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (hole, name: string) => (Object.hasOwn(words, name) ? words[name] : hole));
}
