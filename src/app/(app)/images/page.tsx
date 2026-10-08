import { MediaStudio } from "@/components/media-studio";
import { requireProfile } from "@/lib/auth";
import { IMAGE_SIZES, listMedia } from "@/lib/media";
import { listModels } from "@/lib/models";

export default async function ImagesPage() {
  const { supabase, profile } = await requireProfile();
  const [models, items] = await Promise.all([
    listModels(supabase, true, "image"),
    listMedia(supabase, profile.id, "image"),
  ]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-brand">Images</h1>
        <p className="mt-1 text-sm text-slate-600">Create an image from a description, or restyle one you upload.</p>
      </div>
      <MediaStudio
        kind="image"
        models={models.map((m) => ({ id: m.id, label: m.label }))}
        sizes={IMAGE_SIZES}
        items={items}
      />
    </div>
  );
}
