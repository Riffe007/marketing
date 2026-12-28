-- OpenAI retired the models the hub first shipped with: Sora 2 and its video API on
-- September 24, 2026, and GPT-5 mini on December 11, 2026. GPT Image 2 follows on
-- February 10, 2027. Rows still pointing at them move to the replacements OpenAI names.
-- A label an admin has changed is kept.

update public.llm_models
set model_id = 'gpt-6.1-terra',
    label = case when label = 'GPT-5 mini (OpenAI)' then 'GPT-6.1 Terra (OpenAI)' else label end
where model_id in ('gpt-5-mini', 'gpt-5-mini-2025-08-07')
  and provider_id in (select id from public.llm_providers where preset = 'openai');

update public.llm_models
set model_id = 'gpt-image-2.6-sunburst',
    label = case when label = 'GPT Image 2 (OpenAI)' then 'GPT Image 2.6 Sunburst (OpenAI)' else label end
where model_id in ('gpt-image-2', 'gpt-image-2-2026-04-21')
  and provider_id in (select id from public.llm_providers where preset = 'openai');

-- Video has no replacement yet, so the hub hides it (VIDEO_ENABLED in src/lib/media.ts).
update public.llm_models set enabled = false where kind = 'video' and model_id like 'sora-2%';

-- The Social Media Strategist writes the script instead of starting a video.
update public.agents
set instructions = replace(instructions,
  'Start a short video with create_video for reels or stories when it suits; write the script with the hook',
  'For reels or stories, write a short video script the team can film, with the hook')
where instructions like '%Start a short video with create_video for reels or stories when it suits; write the script with the hook%';
