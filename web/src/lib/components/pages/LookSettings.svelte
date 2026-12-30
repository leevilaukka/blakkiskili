<!--
  Asetukset's look and colour, this browser's only and applied at once (#lib/ui/theme.ts): two rows
  that open to tiles.
-->
<script lang="ts">
  import AccentTiles from "#lib/components/ui/AccentTiles.svelte";
  import SettingRow from "#lib/components/ui/SettingRow.svelte";
  import SettingFold from "#lib/components/ui/SettingFold.svelte";
  import ThemeTiles from "#lib/components/ui/ThemeTiles.svelte";
  import { T } from "#lib/i18n.svelte.ts";
  import { session } from "#lib/session.svelte.ts";
  import { type Accent, accentOf } from "#lib/ui/accents.ts";
  import { isNewYear, newYearWanted, wantNewYear } from "#lib/ui/newyearlook.ts";
  import { accentChoice, applyTheme, chooseAccent, chooseTheme, type ThemeChoice, themeChoice } from "#lib/ui/theme.ts";

  // Light, dark or superdark, or the device's (in the Mini App, Telegram's).
  let theme = $state<ThemeChoice>(themeChoice());
  const themes: { id: ThemeChoice; label: string }[] = $derived([
    { id: "auto", label: session.miniApp ? T.settings.themes.auto_telegram : T.settings.themes.auto },
    { id: "light", label: T.settings.themes.light },
    { id: "dark", label: T.settings.themes.dark },
    { id: "superdark", label: T.settings.themes.superdark },
  ]);
  let accent = $state<Accent>(accentChoice());
</script>

<SettingFold title={T.settings.look} value={themes.find((t) => t.id === theme)!.label} hint={T.settings.look_text}>
  <ThemeTiles {themes} value={theme} {accent} label={T.settings.look} onpick={(t) => chooseTheme((theme = t))} />
</SettingFold>
<SettingFold title={T.settings.accent} value={accentOf(accent).name} valueLang="fi" dot={accentOf(accent).dot} hint={T.settings.accent_text}>
  <AccentTiles value={accent} label={T.settings.accent} onpick={(a) => chooseAccent((accent = a))} />
</SettingFold>
{#if isNewYear(Date.now())}
  <SettingRow label title={T.settings.new_year} hint={T.settings.new_year_text}>
    <input
      type="checkbox"
      switch
      checked={newYearWanted()}
      onchange={(e) => {
        wantNewYear(e.currentTarget.checked);
        applyTheme();
      }}
    />
  </SettingRow>
{/if}
