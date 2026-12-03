// Pure message handling so it is testable without the Workers runtime. M0 only echoes "hello".
export function handleMessage(text: string): string {
  const trimmed = text.trim();
  if (trimmed === "hello") return "hello from rf-realtime";
  return `unknown message: ${trimmed.slice(0, 64)}`;
}
