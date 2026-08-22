// Public marketing/legal page. Content lives in
// components/content/PrivacyContent so it stays identical to the
// "Privacy" tab on /settings -- see HowItWorksContent.tsx's header
// comment for why.
import PrivacyContent from "@/components/content/PrivacyContent";

export default function Privacy() {
  return (
    <main className="flex-1">
      <div className="mx-auto max-w-3xl px-4 pt-16 sm:px-6">
        <PrivacyContent />
      </div>
    </main>
  );
}
