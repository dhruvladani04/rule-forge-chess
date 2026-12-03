import { t } from "@rf/ui";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-2xl p-8">
      <h1 className="text-3xl font-semibold">{t("home.title")}</h1>
      <p className="mt-2">{t("home.tagline")}</p>
      <p className="mt-6 text-sm opacity-70">{t("home.placeholder")}</p>
    </main>
  );
}
