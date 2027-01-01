import type { Difficulty, PromptChoice, PromptPackId } from './types.js';
import {
  formatQuickDrawLabel,
  FUN_QUICKDRAW_CATEGORIES,
  QUICKDRAW_COMBO_PROMPTS,
} from './quickdrawCatalog.js';

type Category = Exclude<PromptPackId, 'mixed'>;

interface RawPromptEntry {
  text: string;
  difficulty: Difficulty;
}

const RAW_PROMPTS: Record<Exclude<Category, 'custom' | 'classic' | 'quickdraw'>, RawPromptEntry[]> = {
  animals: [
    // Includes PRD starter examples
    { text: 'A raccoon taking a passport photo', difficulty: 'family' },
    { text: 'A snail winning a marathon', difficulty: 'family' },
    { text: 'A goat operating an elevator', difficulty: 'family' },
    { text: 'An octopus trying to fold laundry', difficulty: 'family' },
    { text: 'A giraffe stuck in a tiny car', difficulty: 'family' },
    { text: 'A dog playing the trombone', difficulty: 'family' },
    { text: 'A penguin parallel parking a bus', difficulty: 'family' },
    { text: 'A cow trying to hide behind a tree', difficulty: 'family' },
    { text: 'A squirrel doing a cannonball into a pool', difficulty: 'family' },
    { text: 'A turtle checking in at an airport', difficulty: 'family' },
    { text: 'An owl falling asleep during math class', difficulty: 'family' },
    { text: 'A mouse hosting a cooking show', difficulty: 'family' },
    { text: 'A duck leading a parade of backpacks', difficulty: 'family' },
    { text: 'A cat lecturing a goldfish', difficulty: 'family' },
    { text: 'A flamingo riding a unicycle', difficulty: 'family' },
    { text: 'A hippo jumping on a tiny trampoline', difficulty: 'family' },
    { text: 'A bear trying to knit a scarf', difficulty: 'family' },
    { text: 'A hedgehog blowing up a balloon', difficulty: 'absurd' },
    { text: 'A crab running a barbershop', difficulty: 'absurd' },
    { text: 'A frog lifting heavy dumbbells', difficulty: 'family' },
    { text: 'A llama wearing sunglasses in a convertible', difficulty: 'family' },
    { text: 'A beaver building a treehouse', difficulty: 'family' },
    { text: 'A sloth missing the city bus', difficulty: 'family' },
    { text: 'A pelican delivering mail', difficulty: 'family' },
    { text: 'A kangaroo jumping rope with snakes', difficulty: 'absurd' },
    { text: 'A pig wearing rain boots in a puddle', difficulty: 'family' },
    { text: 'A hamster steering a pirate ship', difficulty: 'absurd' },
    { text: 'A whale playing ping pong', difficulty: 'absurd' },
    { text: 'A fox reading a bedtime story to chicks', difficulty: 'family' },
    { text: 'A koala working as a crossing guard', difficulty: 'family' },
    { text: 'A seal balancing a wedding cake', difficulty: 'absurd' },
    { text: 'A pigeon running a hot dog cart', difficulty: 'family' },
    { text: 'A horse trying to use chopsticks', difficulty: 'absurd' },
    { text: 'A sheep getting a fancy haircut', difficulty: 'family' },
    { text: 'A shark learning to play the violin', difficulty: 'absurd' },
    { text: 'A panda walking three tiny dogs', difficulty: 'family' },
    { text: 'A chameleon lost inside a paint store', difficulty: 'absurd' },
    { text: 'A rooster pressing the snooze button', difficulty: 'family' },
    { text: 'An elephant tiptoeing past a sleeping cat', difficulty: 'family' },
    { text: 'A lobster juggling tennis balls', difficulty: 'absurd' },
  ],
  everyday: [
    { text: 'A robot learning how to ice skate', difficulty: 'family' },
    { text: 'A dragon helping a librarian', difficulty: 'family' },
    { text: 'A pirate buying groceries', difficulty: 'family' },
    { text: 'A vacuum cleaner chasing a broom', difficulty: 'family' },
    { text: 'A toaster launching socks into orbit', difficulty: 'absurd' },
    { text: 'A garden gnome mowing the lawn', difficulty: 'family' },
    { text: 'A lamp taking its lightbulb for a walk', difficulty: 'absurd' },
    { text: 'A wizard waiting at the dentist', difficulty: 'family' },
    { text: 'A skateboarder walking a goldfish bowl', difficulty: 'absurd' },
    { text: 'A knight struggling to open a pickle jar', difficulty: 'family' },
    { text: 'A couch potato lifting a TV remote like a trophy', difficulty: 'family' },
    { text: 'A scarecrow waving at a traffic camera', difficulty: 'family' },
    { text: 'A mailbox eating a birthday card', difficulty: 'absurd' },
    { text: 'A cactus getting a hug from a balloon', difficulty: 'absurd' },
    { text: 'A cloud watering a potted plant indoors', difficulty: 'family' },
    { text: 'A superhero stuck folding a fitted sheet', difficulty: 'family' },
    { text: 'A ghost trying to sweep up confetti', difficulty: 'family' },
    { text: 'A broom teaching a mop how to dance', difficulty: 'family' },
    { text: 'A grandfather clock running on a treadmill', difficulty: 'absurd' },
    { text: 'A teapot whistling at a parrot', difficulty: 'family' },
    { text: 'A traffic cone directing a duck parade', difficulty: 'family' },
    { text: 'An alarm clock hiding under a pillow', difficulty: 'family' },
    { text: 'A bowling ball on a seesaw with a feather', difficulty: 'absurd' },
    { text: 'A pair of sneakers climbing a ladder', difficulty: 'family' },
    { text: 'A rubber duck commanding a bathtub fleet', difficulty: 'family' },
    { text: 'A pencil sharpening another pencil', difficulty: 'absurd' },
    { text: 'A trampoline jumping on a tiny house', difficulty: 'absurd' },
    { text: 'A umbrella walking inside during a sunny day', difficulty: 'family' },
    { text: 'A vending machine selling tiny bicycles', difficulty: 'absurd' },
    { text: 'A magnet pulling spoons off a picnic table', difficulty: 'family' },
    { text: 'A rocking chair winning a rock concert', difficulty: 'absurd' },
    { text: 'A piggy bank wearing a detective hat', difficulty: 'family' },
    { text: 'A campfire roasting its own marshmallows', difficulty: 'absurd' },
    { text: 'A statue sneaking a bite of a sandwich', difficulty: 'absurd' },
    { text: 'A bathtub racing down a soapbox hill', difficulty: 'absurd' },
    { text: 'A giant paper clip rescuing a falling leaf', difficulty: 'family' },
  ],
  food: [
    { text: 'A sandwich riding a bicycle', difficulty: 'family' },
    { text: 'A pizza delivering another pizza', difficulty: 'family' },
    { text: 'An astronaut running a lemonade stand', difficulty: 'family' },
    { text: 'A banana slipping on a human shoe', difficulty: 'absurd' },
    { text: 'A pancake flipping itself with a spatula', difficulty: 'family' },
    { text: 'A taco sunbathing on a beach towel', difficulty: 'family' },
    { text: 'A broccoli tree full of treehouses', difficulty: 'family' },
    { text: 'A cupcake blowing out its own candle', difficulty: 'family' },
    { text: 'A noodle swimming in a soup pool', difficulty: 'family' },
    { text: 'A donut playing hula hoop', difficulty: 'family' },
    { text: 'A pickle skateboarding down a banana ramp', difficulty: 'absurd' },
    { text: 'A strawberry wearing a tiny sun hat', difficulty: 'family' },
    { text: 'A marshmallow hiding behind a graham cracker', difficulty: 'family' },
    { text: 'A cheese wheel rolling away from a fork', difficulty: 'family' },
    { text: 'A watermelon lifting pineapple weights', difficulty: 'absurd' },
    { text: 'A slice of toast surfing on butter', difficulty: 'absurd' },
    { text: 'A cookie sneaking out of the cookie jar', difficulty: 'family' },
    { text: 'A pretzel knotted in a yoga pose', difficulty: 'family' },
    { text: 'An ice cream cone trying to stay cool with a fan', difficulty: 'family' },
    { text: 'A carrot playing hide and seek in a salad', difficulty: 'family' },
    { text: 'A burger stacking chairs at a diner', difficulty: 'absurd' },
    { text: 'A waffle playing tic tac toe with berries', difficulty: 'family' },
    { text: 'A spaghetti monster braiding its own hair', difficulty: 'absurd' },
    { text: 'A popcorn kernel skydiving into a bucket', difficulty: 'family' },
    { text: 'An egg wearing a bicycle helmet', difficulty: 'family' },
    { text: 'A teapot pouring soup onto a trampoline', difficulty: 'absurd' },
    { text: 'A grape rolling up a bowling lane', difficulty: 'family' },
    { text: 'A cinnamon roll sailing on a milk wave', difficulty: 'absurd' },
    { text: 'A mushroom holding an umbrella', difficulty: 'family' },
    { text: 'A pumpkin painting a portrait of a pie', difficulty: 'family' },
    { text: 'A bagel walking a sausage dog', difficulty: 'absurd' },
    { text: 'A lemon squeezing orange juice', difficulty: 'family' },
    { text: 'A cherry parachuting onto a sundae', difficulty: 'family' },
    { text: 'A pea pod paddling a canoe', difficulty: 'family' },
    { text: 'A slice of pie measuring itself with a ruler', difficulty: 'absurd' },
    { text: 'A sushi roll riding a conveyor belt coaster', difficulty: 'family' },
  ],
  travel: [
    { text: 'A hot air balloon stuck in a drive-thru', difficulty: 'absurd' },
    { text: 'A submarine parked at a bicycle rack', difficulty: 'absurd' },
    { text: 'A suitcase chasing a departing train', difficulty: 'family' },
    { text: 'A tourist taking a selfie with a grumpy moose', difficulty: 'family' },
    { text: 'A sailboat crossing a giant pancake lake', difficulty: 'absurd' },
    { text: 'A rocket ship waiting at a crosswalk', difficulty: 'family' },
    { text: 'A bicycle built for a family of flamingos', difficulty: 'absurd' },
    { text: 'A camper van pitching its own tent', difficulty: 'family' },
    { text: 'A lighthouse waving goodbye to a ferry', difficulty: 'family' },
    { text: 'A compass arguing with a paper map', difficulty: 'family' },
    { text: 'A tractor racing a scooter on a bridge', difficulty: 'family' },
    { text: 'A train engine sneezing puffs of clouds', difficulty: 'family' },
    { text: 'A kayak navigating a lazy river of lemonade', difficulty: 'absurd' },
    { text: 'A gondola steered by a singing otter', difficulty: 'absurd' },
    { text: 'A school bus crossing a rainbow arch', difficulty: 'family' },
    { text: 'A seagull stealing a pilot hat on the tarmac', difficulty: 'family' },
    { text: 'A camel packing a giant suitcase', difficulty: 'family' },
    { text: 'A helicopter towing a tiny treehouse', difficulty: 'absurd' },
    { text: 'A skateboard rolling through an airport scanner', difficulty: 'family' },
    { text: 'A backpack overflowing with pineapples', difficulty: 'family' },
    { text: 'A unicycle climbing a winding mountain road', difficulty: 'family' },
    { text: 'A Ferris wheel rolling down a beach', difficulty: 'absurd' },
    { text: 'A postcard flying itself to a mailbox', difficulty: 'family' },
    { text: 'A pirate map leading to a grocery cart', difficulty: 'family' },
    { text: 'A cable car stuffed with friendly sheep', difficulty: 'family' },
    { text: 'A blimp towing a flying kite', difficulty: 'family' },
    { text: 'A frog rowing a paper boat down a stream', difficulty: 'family' },
    { text: 'A tugboat pulling an island of palm trees', difficulty: 'absurd' },
    { text: 'A scooter rider carrying three tall hats', difficulty: 'family' },
    { text: 'A knight riding a horse through a car wash', difficulty: 'absurd' },
    { text: 'A penguin packing sunglasses for the beach', difficulty: 'family' },
    { text: 'A space rover drawing hearts in moon dust', difficulty: 'family' },
    { text: 'A parachute landing in a bowl of spaghetti', difficulty: 'absurd' },
    { text: 'A double-decker bus wearing winter earmuffs', difficulty: 'absurd' },
    { text: 'A canoe balancing a stack of pancakes', difficulty: 'absurd' },
    { text: 'A globe spinning a tiny toy airplane', difficulty: 'family' },
  ],
  winter: [
    { text: 'A snowman ordering hot chocolate', difficulty: 'family' },
    { text: 'A cactus wearing a winter coat', difficulty: 'family' },
    { text: 'A polar bear baking gingerbread cookies', difficulty: 'family' },
    { text: 'A reindeer tangled in twinkle lights', difficulty: 'family' },
    { text: 'A penguin snowboarding down a giant staircase', difficulty: 'family' },
    { text: 'A mitten jumping into a lost-and-found box', difficulty: 'family' },
    { text: 'A sled pulled by enthusiastic squirrels', difficulty: 'absurd' },
    { text: 'A pine tree decorating itself with bows', difficulty: 'family' },
    { text: 'A yeti wearing fuzzy bunny slippers', difficulty: 'absurd' },
    { text: 'A snowflake holding a tiny umbrella', difficulty: 'family' },
    { text: 'A snowball bowling down an icicle lane', difficulty: 'family' },
    { text: 'An igloo with a mailbox and flower pot', difficulty: 'family' },
    { text: 'A pair of ice skates dancing without feet', difficulty: 'absurd' },
    { text: 'A gingerbread house getting a fresh coat of icing', difficulty: 'family' },
    { text: 'A scarf stretching across an entire living room', difficulty: 'family' },
    { text: 'A moose wearing glowing antlers at a party', difficulty: 'family' },
    { text: 'A mug of cocoa wearing a tiny beanie', difficulty: 'family' },
    { text: 'A walrus trying to build a snow castle', difficulty: 'family' },
    { text: 'A fireplace roasting marshmallows on stilts', difficulty: 'absurd' },
    { text: 'A snowplow pushing a mountain of popcorn', difficulty: 'absurd' },
    { text: 'A robin wearing knitted leg warmers', difficulty: 'family' },
    { text: 'A candy cane fishing from an ice hole', difficulty: 'absurd' },
    { text: 'A knit hat bouncing on a trampoline', difficulty: 'family' },
    { text: 'A fox leaping into a fluffy snowdrift', difficulty: 'family' },
    { text: 'A snow globe shaken by a curious kitten', difficulty: 'family' },
    { text: 'A ski lift carrying a sofa and lamp', difficulty: 'absurd' },
    { text: 'A woolly mammoth waiting for a warm latte', difficulty: 'absurd' },
    { text: 'A snowman melting beside a cozy toaster', difficulty: 'family' },
    { text: 'A bear wrapping a suspiciously bike-shaped box', difficulty: 'family' },
    { text: 'A pinecone wearing giant sunglasses on skis', difficulty: 'absurd' },
    { text: 'A sleigh parked in front of a lemonade stand', difficulty: 'absurd' },
    { text: 'A squirrel hiding acorns inside a boot', difficulty: 'family' },
    { text: 'An icicle playing xylophone with a spoon', difficulty: 'absurd' },
    { text: 'A seal sliding down a rainbow ice slide', difficulty: 'family' },
    { text: 'A snowman trying on five mismatched scarves', difficulty: 'family' },
    { text: 'A puppy pulling a mitten away from a boot', difficulty: 'family' },
  ],
};

export const CLASSIC_SIMPLE_CLUES: string[] = [
  // Simple nouns & objects
  'Hot air balloon', 'Treehouse', 'Campfire', 'Spaghetti', 'Pirate ship',
  'Volcano', 'Roller coaster', 'Tooth fairy', 'Raincoat', 'Submarine',
  'Peanut butter', 'Scarecrow', 'Doghouse', 'Birthday cake', 'Skateboard',
  'Popcorn', 'Hammock', 'Fireworks', 'Lighthouse', 'Sandcastle',
  'Milkshake', 'Alarm clock', 'Snow angel', 'Backpack', 'Trampoline',
  'Kite', 'Waffle', 'Dinosaur', 'Astronaut', 'Bunk bed',
  'Car wash', 'Lemonade stand', 'Treasure map', 'Bubble bath', 'Hula hoop',
  'Pancakes', 'Parachute', 'Vending machine', 'Picnic', 'Zip line',
  'Lawn chair', 'Wheelbarrow', 'Gumball machine', 'Traffic jam', 'Cactus',
  'Igloo', 'Ferris wheel', 'Paper airplane', 'Marshmallow', 'Watering can',
  'Telescope', 'Roller skates', 'Jack-o-lantern', 'Treadmill', 'Lawn sprinkler',
  'Pizza delivery', 'Windmill', 'Bowling alley', 'Slip and slide', 'Piggy bank',
  'Bumper cars', 'Cotton candy', 'Birdhouse', 'Snow globe', 'Mousetrap',
  'Taco truck', 'Jump rope', 'Subway', 'Seesaw', 'Campground',
  'Sunglasses', 'Toothbrush', 'Watermelon', 'Toaster', 'Canoe',
  'Unicycle', 'Beekeeper', 'Lifeguard', 'Fishing rod', 'Tire swing',
  'Hot dog', 'Milk and cookies', 'Fire truck', 'School bus', 'Shadow puppet',
  'Tree swing', 'Origami', 'Hopscotch', 'Bowling pin', 'Rainy day',
  'Sunrise', 'Butterfly net', 'Snow fort', 'Mailman', 'Dog walker',
  'Lawn flamingo', 'Cupcake', 'Pretzel', 'Anchor', 'Compass',
  'Binoculars', 'Suitcase', 'Banana split', 'Rubber duck', 'Traffic light',
  'Birdcage', 'Mailbox', 'Flashlight', 'Stop sign', 'Paintbrush',
  // Simple actions & ideas
  'Brushing teeth', 'Mowing the lawn', 'Sleepwalking', 'Jumping on a bed',
  'Bowling', 'Snowball fight', 'Surfing', 'Fishing', 'Tug of war',
  'Juggling', 'Sledding', 'Rock climbing', 'Pillow fight', 'Hide and seek',
  'Scuba diving', 'Haircut', 'Magic trick', 'Stargazing', 'Making toast',
  'Walking the dog', 'Ice skating', 'Building a snowman', 'Baking cookies',
  'Blowing bubbles', 'Catching a cold', 'Taking a selfie', 'High five',
  'Opening a present', 'Flying a kite', 'Painting a fence',
];

export const RECOVERY_PROMPTS: string[] = [
  'Smiling sun',
  'Sailboat',
  'Happy cat in a box',
  'Watermelon slice',
  'Friendly robot',
  'Cozy house',
  'Red bicycle',
  'Frog on a lily pad',
  'Snowman',
  'Rocket ship',
];

const CLASSIC_CHOICES: PromptChoice[] = CLASSIC_SIMPLE_CLUES.map((text, idx) => ({
  id: `classic-${String(idx + 1).padStart(3, '0')}`,
  text,
  category: 'classic',
  difficulty: 'family',
}));

export const QUICKDRAW_SINGLE_CHOICES: PromptChoice[] = FUN_QUICKDRAW_CATEGORIES.map((cat, idx) => ({
  id: `qd-s-${String(idx + 1).padStart(3, '0')}`,
  text: formatQuickDrawLabel(cat),
  category: 'quickdraw',
  difficulty: 'family',
}));

export const QUICKDRAW_COMBO_CHOICES: PromptChoice[] = QUICKDRAW_COMBO_PROMPTS.map((combo, idx) => ({
  id: `qd-c-${String(idx + 1).padStart(3, '0')}`,
  text: combo.text,
  category: 'quickdraw',
  difficulty: 'family',
}));

export const QUICKDRAW_CHOICES: PromptChoice[] = [
  ...QUICKDRAW_SINGLE_CHOICES,
  ...QUICKDRAW_COMBO_CHOICES,
];

function buildAllPrompts(): PromptChoice[] {
  const out: PromptChoice[] = [];
  for (const [category, entries] of Object.entries(RAW_PROMPTS) as Array<
    [Exclude<Category, 'custom' | 'classic' | 'quickdraw'>, RawPromptEntry[]]
  >) {
    entries.forEach((entry, idx) => {
      out.push({
        id: `${category}-${String(idx + 1).padStart(3, '0')}`,
        text: entry.text,
        category,
        difficulty: entry.difficulty,
      });
    });
  }
  return out;
}

export const ALL_SCENE_PROMPTS: PromptChoice[] = buildAllPrompts();
export const ALL_PROMPTS: PromptChoice[] = [...CLASSIC_CHOICES, ...ALL_SCENE_PROMPTS];

export const PROMPT_COUNTS_BY_CATEGORY: Record<Exclude<Category, 'custom'>, number> = {
  classic: CLASSIC_CHOICES.length,
  quickdraw: QUICKDRAW_CHOICES.length,
  animals: RAW_PROMPTS.animals.length,
  everyday: RAW_PROMPTS.everyday.length,
  food: RAW_PROMPTS.food.length,
  travel: RAW_PROMPTS.travel.length,
  winter: RAW_PROMPTS.winter.length,
};

export function loadPromptPack(
  packId: PromptPackId,
  difficulty: Difficulty,
  customPrompts: string[] = []
): PromptChoice[] {
  if (packId === 'quickdraw') {
    // Strictly Quick, Draw! singles & combos only (no custom prompts mixed in)
    return QUICKDRAW_CHOICES;
  }

  const customEntries: PromptChoice[] = customPrompts
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    .slice(0, 64)
    .map((text, idx) => ({
      id: `custom-${String(idx + 1).padStart(3, '0')}`,
      text: text.slice(0, 100),
      category: 'custom',
      difficulty: 'family',
    }));

  if (packId === 'custom') {
    return customEntries.length >= 6 ? customEntries : [...customEntries, ...CLASSIC_CHOICES];
  }

  if (packId === 'classic') {
    return customEntries.length > 0 ? [...customEntries, ...CLASSIC_CHOICES] : CLASSIC_CHOICES;
  }

  let base =
    packId === 'mixed'
      ? ALL_SCENE_PROMPTS
      : ALL_SCENE_PROMPTS.filter((p) => p.category === packId);
  if (difficulty === 'family') {
    const fam = base.filter((p) => p.difficulty === 'family');
    // Keep deck big enough even for 8 players + rerolls (need >= 24+ choices)
    if (fam.length >= 24) {
      base = fam;
    }
  } else {
    // Absurd prioritizes absurd prompts first, padded with family prompts
    const abs = base.filter((p) => p.difficulty === 'absurd');
    const fam = base.filter((p) => p.difficulty === 'family');
    base = [...abs, ...fam];
  }

  return customEntries.length > 0 ? [...customEntries, ...base] : base;
}
