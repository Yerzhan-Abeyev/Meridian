import {
  Building2,
  Car,
  Bus,
  Footprints,
  Heart,
  House,
  Landmark,
  Mountain,
  MoonStar,
  Palette,
  ShoppingBag,
  Trees,
  User,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { Preferences } from "@meridian/shared";

// Copy is design: every option gets a specific, warm flavor line — never a
// bare enum value.

export const INTERESTS: ReadonlyArray<{
  value: Preferences["interests"][number];
  label: string;
  icon: LucideIcon;
}> = [
  { value: "food", label: "Food", icon: UtensilsCrossed },
  { value: "history", label: "History", icon: Landmark },
  { value: "nature", label: "Nature", icon: Trees },
  { value: "art", label: "Art", icon: Palette },
  { value: "nightlife", label: "Nightlife", icon: MoonStar },
  { value: "shopping", label: "Shopping", icon: ShoppingBag },
  { value: "adventure", label: "Adventure", icon: Mountain },
  { value: "architecture", label: "Architecture", icon: Building2 },
];

export const TRAVEL_STYLES: ReadonlyArray<{
  value: Preferences["travelStyle"];
  label: string;
  flavor: string;
}> = [
  { value: "relaxed", label: "Relaxed", flavor: "Mornings are for coffee." },
  { value: "balanced", label: "Balanced", flavor: "A little of everything, none of the rush." },
  { value: "packed", label: "Packed", flavor: "See everything, sleep later." },
];

export const PACES: ReadonlyArray<{
  value: Preferences["pace"];
  label: string;
  flavor: string;
}> = [
  { value: "slow", label: "Slow", flavor: "Wander, linger, repeat." },
  { value: "moderate", label: "Moderate", flavor: "Steady, with room to breathe." },
  { value: "fast", label: "Fast", flavor: "Keep it moving." },
];

export const BUDGETS: ReadonlyArray<{
  value: Preferences["budget"];
  label: string;
  flavor: string;
}> = [
  { value: "shoestring", label: "Shoestring", flavor: "Great days, small bills." },
  { value: "mid", label: "Mid-range", flavor: "Comfortable without the fuss." },
  { value: "luxury", label: "Luxury", flavor: "Treat yourself properly." },
];

export const GROUPS: ReadonlyArray<{
  value: Preferences["group"];
  label: string;
  icon: LucideIcon;
}> = [
  { value: "solo", label: "Solo", icon: User },
  { value: "couple", label: "Couple", icon: Heart },
  { value: "family", label: "Family", icon: House },
  { value: "friends", label: "Friends", icon: Users },
];

export const MOBILITY: ReadonlyArray<{
  value: Preferences["mobility"];
  label: string;
  icon: LucideIcon;
}> = [
  { value: "walking", label: "On foot", icon: Footprints },
  { value: "transit", label: "Public transit", icon: Bus },
  { value: "car", label: "By car", icon: Car },
];
