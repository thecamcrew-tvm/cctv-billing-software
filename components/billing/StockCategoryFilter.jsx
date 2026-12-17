import { inventoryCategories } from "@/lib/inventoryFilters";

export default function StockCategoryFilter({ categories, products, value, onChange, disabled, history = [] }) {
  const { options } = inventoryCategories(categories, products);
  const choices = new Map(options.map(item => [item.key, item]));
  for (const item of history) {
    if (item.categoryKey && !choices.has(item.categoryKey)) {
      choices.set(item.categoryKey, { key: item.categoryKey, name: item.category });
    }
  }
  if (value && !choices.has(value)) choices.set(value, { key: value, name: "Previous category" });
  return <label>Category
    <select className="field" value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
      <option value="">All Categories</option>
      {Array.from(choices.values(), item => <option key={item.key} value={item.key}>
        {item.name}{item.inactive ? " (inactive)" : ""}
      </option>)}
    </select>
  </label>;
}
