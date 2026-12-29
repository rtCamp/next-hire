import { computed, ref, watch, type Ref } from "vue";
import { saveSetting, type Settings } from "../../data/settings";

export function useSettingsForm<F>(
  settings: () => Settings,
  read: (data: Settings) => F,
  onSaved: () => void
) {
  const form = ref(read(settings())) as Ref<F>;
  const saved = computed(() => JSON.stringify(read(settings())));
  const changed = computed(() => JSON.stringify(form.value) !== saved.value);
  const saving = ref(false);
  const error = ref<string | null>(null);
  let submitted: string | null = null;

  function reset() {
    form.value = read(settings());
    error.value = null;
  }
  watch(form, () => (error.value = null), { deep: true });

  watch(settings, (now, before) => {
    const fresh = read(now);
    form.value =
      submitted !== null && JSON.stringify(form.value) === submitted
        ? fresh
        : merge(form.value, read(before), fresh);
    submitted = null;
  });

  async function save(params: Record<string, unknown>) {
    saving.value = true;
    submitted = JSON.stringify(form.value);
    try {
      if (
        await saveSetting(
          "save_settings",
          params,
          "Saved",
          (message) => (error.value = message)
        )
      )
        onSaved();
      else submitted = null;
    } finally {
      saving.value = false;
    }
  }

  return { form, changed, saving, error, reset, save };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function merge<T>(edited: T, before: T, now: T): T {
  if (isRecord(edited) && isRecord(before) && isRecord(now)) {
    const merged: Record<string, unknown> = { ...edited };
    for (const key of Object.keys(now)) {
      merged[key] = merge(edited[key], before[key], now[key]);
    }
    return merged as T;
  }
  return JSON.stringify(edited) === JSON.stringify(before) ? now : edited;
}

export function wholeNumber(
  text: string | number | null | undefined
): number | null {
  if (text === "" || text == null) return null;
  const value = Math.max(0, Math.floor(Number(text)));
  return Number.isFinite(value) ? value : null;
}

export function textOrNull(
  text: string | number | null | undefined
): string | null {
  const value = String(text ?? "").trim();
  return value || null;
}
