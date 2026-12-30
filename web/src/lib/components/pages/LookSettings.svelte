<!--
  Asetukset's look and colour, this browser's only and applied at once (#lib/ui/theme.ts): two rows
  that open to tiles.
-->
<script lang="ts">
  import AccentTiles from "#lib/components/ui/AccentTiles.svelte";
  import SettingRow from "#lib/components/ui/SettingRow.svelte";
  import SettingFold from "#lib/components/ui/SettingFold.svelte";
  import ThemeTiles from "#lib/components/ui/ThemeTiles.svelte";
  import { haptic } from "#lib/app/miniapp.ts";
  import { T } from "#lib/i18n.svelte.ts";
  import { session } from "#lib/session.svelte.ts";
  import { tick } from "svelte";
  import { type Accent, accentOf, allPicked, HIDDEN_ACCENT } from "#lib/ui/accents.ts";
  import { sparkle } from "#lib/ui/sparkle.ts";
  import { isNewYear, newYearWanted, wantNewYear } from "#lib/ui/newyearlook.ts";
  import { accentChoice, applyTheme, chooseAccent, chooseTheme, findHidden, hiddenFound, type ThemeChoice, themeChoice } from "#lib/ui/theme.ts";

  // Light, dark or superdark, or the device's (in the Mini App, Telegram's).
  let theme = $state<ThemeChoice>(themeChoice());
  const themes: { id: ThemeChoice; label: string }[] = $derived([
    { id: "auto", label: session.miniApp ? T.settings.themes.auto_telegram : T.settings.themes.auto },
    { id: "light", label: T.settings.themes.light },
    { id: "dark", label: T.settings.themes.dark },
    { id: "superdark", label: T.settings.themes.superdark },
  ]);
  let accent = $state<Accent>(accentChoice());
  // Every colour tried during one visit brings out the hidden one (accents.ts), with nothing said.
  let hidden = $state(hiddenFound());
  const picked = new Set<Accent>([accentChoice()]);
  let tiles = $state<HTMLElement>();
  async function pickAccent(a: Accent) {
    chooseAccent((accent = a));
    picked.add(a);
    if (hidden || !allPicked(picked)) return;
    findHidden();
    hidden = true;
    haptic("success");
    await tick();
    const found = tiles?.querySelector(`input[value="${HIDDEN_ACCENT.id}"] + span`);
    if (found) sparkle(found, 12);
  }
</script>

<SettingFold title={T.settings.look} value={themes.find((t) => t.id === theme)!.label} hint={T.settings.look_text}>
  <ThemeTiles {themes} value={theme} {accent} label={T.settings.look} onpick={(t) => chooseTheme((theme = t))} />
</SettingFold>
<SettingFold title={T.settings.accent} value={accentOf(accent).name} valueLang="fi" dot={accentOf(accent).dot} hint={T.settings.accent_text}>
  <div bind:this={tiles}><AccentTiles value={accent} {hidden} label={T.settings.accent} onpick={pickAccent} /></div>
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
