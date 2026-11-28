export const weekdayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const absenceLabels = {
  leave: 'Approved leave',
  comp_off: 'Approved comp-off',
  unavailable: 'Unavailable',
};

export function dateLabel(date, options = { weekday: 'long', month: 'long', day: 'numeric' }) {
  return new Intl.DateTimeFormat('en', { timeZone: 'UTC', ...options }).format(new Date(`${date}T00:00:00Z`));
}

export function catalogLookups(catalog) {
  const byId = items => new Map(items.map(item => [item.id, item]));
  return {
    employees: byId(catalog.employees), pods: byId(catalog.pods), brands: byId(catalog.brands),
    processes: byId(catalog.brands.flatMap(brand => brand.processes.map(process => ({
      ...process, brandId: brand.id, brandName: brand.name,
    })))),
  };
}
