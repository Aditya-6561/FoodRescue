// Entirely synthetic and isolated from the operational database.
module.exports = function scenario({ vans = 3, window = 22, meals = 100 } = {}) {
  const point = (name, latitude, longitude) => ({ name, latitude, longitude });
  const depot = point('Yelahanka hub', 13.11, 77.584);
  const foods = [
    {
      name: 'Vegetable pulao',
      from: point('Campus kitchen', 13.121, 77.571),
      diet: 'vegetarian',
      meals,
      deadline: 100,
    },
    {
      name: 'Chicken curry',
      from: point('Lake canteen', 13.113, 77.593),
      diet: 'non-vegetarian',
      meals: 90,
      deadline: window,
    },
    {
      name: 'Dal & rice',
      from: point('Hostel mess', 13.095, 77.565),
      diet: 'vegan',
      meals: 80,
      deadline: 75,
    },
    { name: 'Idli', from: point('Market kitchen', 13.092, 77.607), diet: 'vegan', meals: 70, deadline: 65 },
  ].map((f, i) => ({ ...f, id: i + 1, blocked: [] }));
  const centres = [
    { ...point('Annapurna', 13.107, 77.585), meals: 90, preference: 'any', urgency: 'critical' },
    { ...point('Hope Kitchen', 13.082, 77.556), meals: 100, preference: 'vegetarian', urgency: 'high' },
    { ...point('Sneha', 13.054, 77.606), meals: 80, preference: 'vegan', urgency: 'normal' },
    { ...point('Asha', 13.074, 77.634), meals: 70, preference: 'vegetarian', urgency: 'normal' },
  ].map((c, i) => ({ ...c, id: i + 1, deadline: 120 }));
  const fleet = [120, 100, 80].map((capacity, i) => ({
    id: i + 1,
    name: 'Van 0' + (i + 1),
    capacity,
    active: i < vans,
  }));
  return { foods, centres, depot, fleet };
};
