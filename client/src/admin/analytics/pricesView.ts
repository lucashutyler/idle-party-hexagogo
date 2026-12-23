import { OUTCOME_MIN_SALES } from '@idle-party-rpg/shared';
import type { OutcomePriceRow, OutcomeReport } from '@idle-party-rpg/shared';
import { escapeHtml } from '../api';
import { card, change, choiceHtml, columns, empty, line, section, share, sortableTable, stat, table, whole } from './charts';
import type { SortColumn } from './charts';
import { defaultSort, intro } from './outcomeViews';
import type { OutcomeChoices } from './outcomeViews';

const PRICE_ROWS = 100;
const TOO_FEW = 'Too few sales';

const each = (price: number): string => (price < 100 ? String(Math.round(price * 10) / 10) : whole(price));
const priceText = (price: number | null, none: string): string => (price === null ? none : each(price));
/** Of the copies that left the Market, those that were bought. */
const soldShare = ({ units, unsold }: OutcomePriceRow): number | null => (units + unsold > 0 ? units / (units + unsold) : null);
const rise = ({ average, previousAverage }: OutcomePriceRow): number | null => (average !== null && previousAverage ? average / previousAverage : null);

const PRICE_COLUMNS: SortColumn<OutcomePriceRow>[] = [
  { key: 'label', label: 'Item', value: row => row.label },
  { key: 'average', label: 'Average price', value: row => row.average, html: row => priceText(row.average, TOO_FEW) },
  { key: 'before', label: 'Period before', value: row => row.previousAverage, html: row => priceText(row.previousAverage, '—') },
  { key: 'change', label: 'Change', value: rise, html: row => change(row.average, row.previousAverage) },
  { key: 'value', label: 'Full value', value: row => row.value },
  { key: 'sales', label: 'Sales', value: row => row.sales },
  { key: 'units', label: 'Copies sold', value: row => row.units },
  { key: 'gold', label: 'Sold for, in all', value: row => row.gold },
  { key: 'listed', label: 'Put up', value: row => row.listed },
  { key: 'unsold', label: 'Came back unsold', value: row => row.unsold },
  { key: 'share', label: 'Share that sold', value: soldShare, html: row => share(row.units, row.units + row.unsold) },
];

export function pricesHtml(r: OutcomeReport, choices: OutcomeChoices): string {
  const { daily, items } = r.market;
  const total = (field: 'sales' | 'gold' | 'fees'): number => daily.reduce((sum, day) => sum + day[field], 0);
  const days = daily.filter(day => day.sales > 0).reverse()
    .map(day => `<tr><td>${day.day}</td>${[day.sales, day.gold, day.fees].map(value => `<td class="analytics-num">${whole(value)}</td>`).join('')}</tr>`).join('');
  return `
    ${intro(r, `Prices are gold for one, before the fee. An average needs ${OUTCOME_MIN_SALES} sales. An enhanced item has a price of its own. Sales with staff are left out.`)}
    <div class="admin-stats">
      ${stat('Sales', total('sales'))}
      ${stat('Gold paid', total('gold'))}
      ${stat('Fees kept by the Market', total('fees'))}
    </div>
    ${items.length === 0 ? empty('Nothing was put on the Market in this range yet.') : `
      ${section('Day by day', `<div class="analytics-grid">
        ${card('Gold paid each day', columns(daily, d => d.gold, whole))}
        ${card('Fees each day', columns(daily, d => d.fees, whole))}
      </div>
      ${days && `<details class="analytics-table-toggle"><summary>Show as a table</summary>${table('Market day by day', ['Day', '#Sales', '#Gold paid', '#Fees'], days)}</details>`}`)}
      ${section('Price of one item', priceHtml(r, choices.priceItem))}
      ${section(`Every item <span class="admin-count-badge">${items.length}</span>`, `
        <p class="analytics-note">Full value is what one sells for now at a shop that pays all of it, and the lowest price the Market takes. The share that sold leaves out what is still up for sale.</p>
        ${sortableTable('prices', PRICE_COLUMNS, items, choices.sorts.prices ?? defaultSort('prices'), PRICE_ROWS)}`)}`}`;
}

function priceHtml(r: OutcomeReport, chosenId: string): string {
  const priced = r.market.items.filter(item => item.average !== null);
  if (priced.length === 0) return empty(`No item has ${OUTCOME_MIN_SALES} sales in this range yet.`);
  const item = priced.find(({ id }) => id === chosenId) ?? priced[0];
  const options = priced.map(({ id, label }) => ({ value: id, label })).sort((a, b) => a.label.localeCompare(b.label));
  const days = r.market.daily.map(({ day }, i) => ({ day, price: item.daily[i] ?? null }));
  const rows = days.filter(({ price }) => price !== null).reverse().map(({ day, price }) => `<tr><td>${day}</td><td class="analytics-num">${each(price!)}</td></tr>`).join('');
  return `
    <div class="analytics-filters">${choiceHtml('priceItem', 'Item', options, item.id)}</div>
    <div class="analytics-grid">${card(`${item.label}: average price each day`, `${line(days, d => d.price, price => `${each(price)} gold`, 'no sales')}
      <p class="analytics-note">The line breaks on days without a sale. One sale can make a day's price.${item.value === null ? '' : ` Full value now: ${escapeHtml(each(item.value))}.`}</p>`)}</div>
    <details class="analytics-table-toggle"><summary>Show as a table</summary>${table('Average price each day', ['Day', '#Average price'], rows)}</details>`;
}
