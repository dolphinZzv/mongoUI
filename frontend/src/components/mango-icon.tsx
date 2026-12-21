/** Small mango mark used for the built-in AI assistant. */
export function MangoIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M13.2 5.1c3.1-.4 5.5 1.6 6 4.5.7 4.1-2.6 8.7-7.2 9.8-4.4 1-7.8-1.7-7.8-5.5 0-4.1 3.8-7.8 9-8.8Z"
        fill="#f59e0b"
      />
      <path
        d="M11.2 5.6c1.4-1.2 3.1-1.8 4.8-1.7-.5 1.9-2 3.3-4.2 3.8l-.6-2.1Z"
        fill="#3f6b45"
      />
      <path
        d="M13.1 5.5c-.2 1.6-.8 2.9-1.8 4"
        stroke="#2f4a33"
        strokeWidth="1.2"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M10.8 9.3c1.6-.5 3.2-.2 4.4.8"
        stroke="#fde68a"
        strokeWidth="1.2"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  )
}
