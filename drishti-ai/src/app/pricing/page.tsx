// Public marketing page. Content lives in components/content/PricingContent
// so it stays identical to the "Pricing" tab on /settings -- see
// HowItWorksContent.tsx's header comment for why.
import PricingContent from "@/components/content/PricingContent";

export default function Pricing() {
  return (
    <main className="flex-1 px-4 pt-16 sm:px-6">
      <PricingContent />
    </main>
  );
}
