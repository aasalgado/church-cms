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

  const {
    "event-banner": eventBannerContent,
    hero: heroContent,
    "class-schedule": classScheduleContent,
    "studio-introduction": studioIntroductionContent,
    "dance-styles": danceStylesContent,
    instructor: instructorContent,
    "location-contact": locationContactContent,
    navbar: siteContent,
    footer: siteFooterContent,
  } = await contentService.getAllPublished();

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
