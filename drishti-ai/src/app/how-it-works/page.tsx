// Public marketing page. Content lives in components/content/HowItWorksContent
// so it stays identical to the "How it works" tab on /settings (the
// signed-in surface for the same material) -- see that file's header
// comment.
import HowItWorksContent from "@/components/content/HowItWorksContent";

export default function HowItWorks() {
  return (
    <main className="flex-1">
      <div className="mx-auto max-w-4xl px-4 pt-16 sm:px-6">
        <HowItWorksContent />
      </div>
    </main>
  );
}
