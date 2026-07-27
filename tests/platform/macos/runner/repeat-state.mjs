export function parseSpotifyRepeatState(
  checkedValue,
  labelValue
) {
  const checked = String(checkedValue || "").toLowerCase();
  const label = String(labelValue || "").toLowerCase();
  if (
    checked === "mixed" ||
    /disable repeat one|repeat one on/.test(label)
  ) {
    return "one";
  }
  if (
    checked === "true" ||
    /enable repeat one|repeat context/.test(label)
  ) {
    return "context";
  }
  if (
    checked === "false" ||
    /^enable repeat$/.test(label)
  ) {
    return "off";
  }
  if (/disable repeat/.test(label)) return "one";
  return "unknown";
}
