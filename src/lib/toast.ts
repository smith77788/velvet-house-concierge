// Toasts without putting sonner (~70 KB) into the first page load: the
// library is fetched on the first toast, together with the lazy <Toaster />.
type Sonner = typeof import("sonner");
type Message = Parameters<Sonner["toast"]>[0];
type Options = Parameters<Sonner["toast"]>[1];

let loading: Promise<Sonner> | null = null;

function show(pick: (sonner: Sonner) => void): void {
  loading ??= import("sonner");
  loading.then(pick).catch(() => {
    loading = null;
  });
}

export const toast = Object.assign(
  (message: Message, options?: Options) => show((s) => s.toast(message, options)),
  {
    success: (message: Message, options?: Options) =>
      show((s) => s.toast.success(message, options)),
    error: (message: Message, options?: Options) => show((s) => s.toast.error(message, options)),
    message: (message: Message, options?: Options) =>
      show((s) => s.toast.message(message, options)),
    info: (message: Message, options?: Options) => show((s) => s.toast.info(message, options)),
    warning: (message: Message, options?: Options) =>
      show((s) => s.toast.warning(message, options)),
  },
);
