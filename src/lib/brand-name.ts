/** Decorative marks an owner may put around the brand («•Trump Curves•»). */
const ORNAMENTS = /[•·∙●◦*✦✧★☆♠♤]+/g;

/**
 * The brand name without its ornaments, for tight spots (the top bar, a
 * letter-spaced kicker) where the marks read as stray dots.
 */
export const plainBrandName = (name: string): string =>
  name.replace(ORNAMENTS, " ").replace(/\s+/g, " ").trim() || name;
