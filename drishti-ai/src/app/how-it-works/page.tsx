// Public marketing page. Content lives in components/content/HowItWorksContent
// so it stays identical to the "How it works" tab on /settings (the
// signed-in surface for the same material) -- see that file's header
// comment.
import HowItWorksContent from "@/components/content/HowItWorksContent";

export default function HowItWorks() {
  return (
    <main className="flex-1">
      <div className="pt-16">
        <HowItWorksContent fullBleed />
      </div>
    </main>
  );
}
