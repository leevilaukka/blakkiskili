<script lang="ts">
  // The admin page's analytics tab: averages and medians, and the numbers as a CSV or Excel file.
  import type { AdminView } from "#shared/api.ts";
  import { adminCsv, adminExportSheets, adminMetrics } from "#lib/admin-export.ts";
  import { errorText } from "#lib/api.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import Stat from "#lib/components/ui/Stat.svelte";
  import { fill, intlLocale, lang, T } from "#lib/i18n.svelte.ts";

  /** `exporting` is the page's, so an export under way still shows when the tab is changed. */
  let { view, exporting = $bindable(), error = $bindable() }: { view: AdminView; exporting: boolean; error: string } = $props();

  const n = $derived(new Intl.NumberFormat(intlLocale()));
  const metrics = $derived(adminMetrics(view, lang.current));
  const formatMetric = (value: number) => n.format(Math.round(value * 100) / 100);

  function saveFile(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function exportCsv() {
    saveFile(new Blob([adminCsv(view, lang.current)], { type: "text/csv;charset=utf-8" }), `${T.admin.analytics.file}.csv`);
  }

  async function exportExcel() {
    exporting = true;
    error = "";
    try {
      const { default: ExcelJS } = await import("exceljs");
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Bläkkiskili";
      for (const table of adminExportSheets(view, lang.current)) {
        const sheet = workbook.addWorksheet(table.name);
        sheet.columns = table.columns.map((column) => ({ width: Math.min(40, Math.max(14, column.length + 4)) }));
        sheet.addRow(table.columns);
        sheet.getRow(1).font = { bold: true };
        for (const row of table.rows) sheet.addRow(row);
        sheet.views = [{ state: "frozen", ySplit: 1 }];
      }
      const content = await workbook.xlsx.writeBuffer();
      saveFile(
        new Blob([new Uint8Array(content)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
        `${T.admin.analytics.file}.xlsx`,
      );
    } catch (e) {
      error = errorText(e);
    } finally {
      exporting = false;
    }
  }
</script>

<section class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
  <div>
    <h2>{T.admin.analytics.title}</h2>
    <p class="text-secondary">{T.admin.analytics.text}</p>
  </div>
  <div class="flex flex-wrap gap-2">
    <button class="btn btn-ghost" disabled={exporting} onclick={exportCsv}><Icon name="download" /> CSV</button>
    <button class="btn btn-ghost" disabled={exporting} onclick={exportExcel}><Icon name="download" /> {exporting ? T.admin.analytics.excel_busy : T.admin.analytics.excel}</button>
  </div>
</section>
<div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
  {#each metrics as metric (metric.label)}
    <Stat
      label={metric.label}
      value={formatMetric(metric.average)}
      unit={metric.unit}
      sub={fill(T.admin.analytics.median, { median: formatMetric(metric.median), n: n.format(metric.sampleSize) })}
    />
  {/each}
</div>
<section class="card card-panel">
  <h2 class="flex items-center gap-2">{T.admin.tools.title}</h2>
  <!-- our own markup only (the texts' <code>) -->
  <p class="text-secondary">{@html T.admin.tools.text_html}</p>
</section>
