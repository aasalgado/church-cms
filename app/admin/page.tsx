import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";
import AdminPageClient from "./page.client";
import contentService from "@/lib/content-service";
import { requireAdmin } from "@/lib/auth/require-admin";

export default async function AdminPage() {
  const auth = await requireAdmin();

  if (auth.status === "unauthenticated") {
    redirect("/auth/login");
  }

  if (auth.status === "infrastructure-error") {
    throw new Error("Administrator authentication unavailable");
  }

  const eventBannerContent = await contentService.getPublished("event-banner");
  const heroContent = await contentService.getPublished("hero");
  const classScheduleContent =
    await contentService.getPublished("class-schedule");
  const studioIntroductionContent = await contentService.getPublished(
    "studio-introduction",
  );
  const danceStylesContent = await contentService.getPublished("dance-styles");
  const instructorContent = await contentService.getPublished("instructor");
  const locationContactContent =
    await contentService.getPublished("location-contact");
  const siteContent = await contentService.getPublished("navbar");
  const siteFooterContent = await contentService.getPublished("footer");

  return (
    <AdminPageClient
      eventBannerContent={eventBannerContent}
      heroContent={heroContent}
      classScheduleContent={classScheduleContent}
      studioIntroductionContent={studioIntroductionContent}
      danceStylesContent={danceStylesContent}
      instructorContent={instructorContent}
      locationContactContent={locationContactContent}
      siteContent={siteContent}
      siteFooterContent={siteFooterContent}
    />
  );
}
