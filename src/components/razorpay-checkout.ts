import type { RazorpayCheckout } from "@/lib/services/billing";

/** Opens Razorpay Checkout. Card and bank details are entered in Razorpay's own frame, never in this page. */

interface Confirmation {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}
interface RazorpayWindow {
  Razorpay?: new (options: Record<string, unknown>) => { open(): void };
}

const SRC = "https://checkout.razorpay.com/v1/checkout.js";
let loading: Promise<void> | null = null;

function loadScript() {
  if ((window as RazorpayWindow).Razorpay) return Promise.resolve();
  return (loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SRC;
    script.onload = () => resolve();
    script.onerror = () => {
      loading = null; // a later click tries again
      script.remove();
      reject(new Error("Razorpay Checkout could not be loaded. Check your connection and try again."));
    };
    document.head.appendChild(script);
  }));
}

/** Resolves with the confirmation to send to the server, or null when the customer closed the window. */
export async function openRazorpay(checkout: RazorpayCheckout): Promise<{ orderId: string; paymentId: string; signature: string } | null> {
  await loadScript();
  const Razorpay = (window as RazorpayWindow).Razorpay;
  if (!Razorpay) throw new Error("Razorpay Checkout could not be loaded. Check your connection and try again.");
  return new Promise((resolve) => {
    new Razorpay({
      key: checkout.key,
      order_id: checkout.orderId,
      amount: checkout.amount,
      currency: checkout.currency,
      name: "AIVEERA",
      description: checkout.description,
      prefill: { name: checkout.name, email: checkout.email },
      theme: { color: "#1d4ed8" },
      handler: (r: Confirmation) => resolve({ orderId: r.razorpay_order_id, paymentId: r.razorpay_payment_id, signature: r.razorpay_signature }),
      modal: { ondismiss: () => resolve(null), confirm_close: true },
    }).open();
  });
}
