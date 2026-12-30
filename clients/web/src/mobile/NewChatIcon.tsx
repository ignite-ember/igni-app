/**
 * New chat at the foot of the phone's chats: the tab bar's chat bubble
 * with a plus in it, so it reads as "add a chat" rather than the pencil's
 * "edit". Drawn as igni's own icons are (Icons.tsx): a 16 px grid, a
 * 1.6 px round stroke in the text colour.
 */
export function NewChatIcon({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0 }}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8l-3 2.5v-2.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z" />
      <path d="M8 5.5v4M6 7.5h4" />
    </svg>
  );
}
