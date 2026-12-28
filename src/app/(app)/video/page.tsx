import { notFound } from "next/navigation";
import { MediaStudio } from "@/components/media-studio";
import { requireProfile } from "@/lib/auth";
import { VIDEO_ENABLED, VIDEO_SECONDS, VIDEO_SIZES, listMedia } from "@/lib/media";
import { listModels } from "@/lib/models";

export default async function VideoPage() {
  const { supabase, profile } = await requireProfile();
  if (!VIDEO_ENABLED) notFound();
  const [models, items] = await Promise.all([
    listModels(supabase, true, "video"),
    listMedia(supabase, profile.id, "video"),
  ]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-brand">Video</h1>
        <p className="mt-1 text-sm text-slate-600">Create a short video from a description, or bring an image to life.</p>
      </div>
      <MediaStudio
        kind="video"
        models={models.map((m) => ({ id: m.id, label: m.label }))}
        sizes={VIDEO_SIZES} lengths={VIDEO_SECONDS}
        items={items}
      />
    </div>
  );
}
