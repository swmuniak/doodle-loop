export const QUICKDRAW_ALL_CATEGORIES: readonly string[] = [
  'aircraft carrier', 'airplane', 'alarm clock', 'ambulance', 'angel', 'animal migration', 'ant', 'anvil',
  'apple', 'arm', 'asparagus', 'axe', 'backpack', 'banana', 'bandage', 'barn', 'baseball', 'baseball bat',
  'basket', 'basketball', 'bat', 'bathtub', 'beach', 'bear', 'beard', 'bed', 'bee', 'belt', 'bench',
  'bicycle', 'binoculars', 'bird', 'birthday cake', 'blackberry', 'blueberry', 'book', 'boomerang',
  'bottlecap', 'bowtie', 'bracelet', 'brain', 'bread', 'bridge', 'broccoli', 'broom', 'bucket', 'bulldozer',
  'bus', 'bush', 'butterfly', 'cactus', 'cake', 'calculator', 'calendar', 'camel', 'camera', 'camouflage',
  'campfire', 'candle', 'cannon', 'canoe', 'car', 'carrot', 'castle', 'cat', 'ceiling fan', 'cello',
  'cell phone', 'chair', 'chandelier', 'church', 'circle', 'clarinet', 'clock', 'cloud', 'coffee cup',
  'compass', 'computer', 'cookie', 'cooler', 'couch', 'cow', 'crab', 'crayon', 'crocodile', 'crown',
  'cruise ship', 'cup', 'diamond', 'dishwasher', 'diving board', 'dog', 'dolphin', 'donut', 'door',
  'dragon', 'dresser', 'drill', 'drums', 'duck', 'dumbbell', 'ear', 'elbow', 'elephant', 'envelope',
  'eraser', 'eye', 'eyeglasses', 'face', 'fan', 'feather', 'fence', 'finger', 'fire hydrant', 'fireplace',
  'firetruck', 'fish', 'flamingo', 'flashlight', 'flip flops', 'floor lamp', 'flower', 'flying saucer',
  'foot', 'fork', 'frog', 'frying pan', 'garden', 'garden hose', 'giraffe', 'goatee', 'golf club',
  'grapes', 'grass', 'guitar', 'hamburger', 'hammer', 'hand', 'harp', 'hat', 'headphones', 'hedgehog',
  'helicopter', 'helmet', 'hexagon', 'hockey puck', 'hockey stick', 'horse', 'hospital', 'hot air balloon',
  'hot dog', 'hot tub', 'hourglass', 'house', 'house plant', 'hurricane', 'ice cream', 'jacket', 'jail',
  'kangaroo', 'key', 'keyboard', 'knee', 'knife', 'ladder', 'lantern', 'laptop', 'leaf', 'leg',
  'light bulb', 'lighter', 'lighthouse', 'lightning', 'line', 'lion', 'lipstick', 'lobster', 'lollipop',
  'mailbox', 'map', 'marker', 'matches', 'megaphone', 'mermaid', 'microphone', 'microwave', 'monkey',
  'moon', 'mosquito', 'motorbike', 'mountain', 'mouse', 'moustache', 'mouth', 'mug', 'mushroom', 'nail',
  'necklace', 'nose', 'ocean', 'octagon', 'octopus', 'onion', 'oven', 'owl', 'paintbrush', 'paint can',
  'palm tree', 'panda', 'pants', 'paper clip', 'parachute', 'parrot', 'passport', 'peanut', 'pear',
  'peas', 'pencil', 'penguin', 'piano', 'pickup truck', 'picture frame', 'pig', 'pillow', 'pineapple',
  'pizza', 'pliers', 'police car', 'pond', 'pool', 'popsicle', 'postcard', 'potato', 'power outlet',
  'purse', 'rabbit', 'raccoon', 'radio', 'rain', 'rainbow', 'rake', 'remote control', 'rhinoceros',
  'rifle', 'river', 'roller coaster', 'rollerskates', 'sailboat', 'sandwich', 'saw', 'saxophone',
  'school bus', 'scissors', 'scorpion', 'screwdriver', 'sea turtle', 'see saw', 'shark', 'sheep', 'shoe',
  'shorts', 'shovel', 'sink', 'skateboard', 'skull', 'skyscraper', 'sleeping bag', 'smiley face', 'snail',
  'snake', 'snorkel', 'snowflake', 'snowman', 'soccer ball', 'sock', 'speedboat', 'spider', 'spoon',
  'spreadsheet', 'square', 'squiggle', 'squirrel', 'stairs', 'star', 'steak', 'stereo', 'stethoscope',
  'stitches', 'stop sign', 'stove', 'strawberry', 'streetlight', 'string bean', 'submarine', 'suitcase',
  'sun', 'swan', 'sweater', 'swing set', 'sword', 'syringe', 'table', 'teapot', 'teddy-bear', 'telephone',
  'television', 'tennis racquet', 'tent', 'The Eiffel Tower', 'The Great Wall of China', 'The Mona Lisa',
  'tiger', 'toaster', 'toe', 'toilet', 'tooth', 'toothbrush', 'toothpaste', 'tornado', 'tractor',
  'traffic light', 'train', 'tree', 'triangle', 'trombone', 'truck', 'trumpet', 't-shirt', 'umbrella',
  'underwear', 'van', 'vase', 'violin', 'washing machine', 'watermelon', 'waterslide', 'whale', 'wheel',
  'windmill', 'wine bottle', 'wine glass', 'wristwatch', 'yoga', 'zebra', 'zigzag',
];

export const BORING_QUICKDRAW_CATEGORIES: ReadonlySet<string> = new Set([
  // Geometry & simple lines
  'circle', 'hexagon', 'line', 'octagon', 'square', 'squiggle', 'triangle', 'zigzag',
  // Boring, abstract, or confusing
  'animal migration', 'camouflage', 'spreadsheet', 'stitches', 'power outlet', 'floor lamp',
  'ceiling fan', 'dresser', 'dishwasher', 'eraser', 'paper clip', 'nail', 'bottlecap',
  'map', 'postcard', 'passport', 'calendar', 'calculator', 'envelope', 'picture frame',
  'fence', 'door', 'stairs', 'table', 'chair', 'bench', 'couch', 'bed', 'sink', 'stove',
  'oven', 'microwave', 'washing machine', 'cooler', 'bucket', 'basket', 'pillow', 'sleeping bag',
  // Body parts & plain clothing basics
  'arm', 'ear', 'elbow', 'eye', 'face', 'finger', 'foot', 'hand', 'knee', 'leg', 'mouth',
  'nose', 'toe', 'tooth', 'beard', 'goatee', 'moustache', 'belt', 'bracelet', 'necklace',
  'pants', 'shorts', 'sock', 'sweater', 't-shirt', 'underwear', 'jacket', 'shoe', 'purse', 'lipstick',
  // Vague scenery & plain items
  'bush', 'grass', 'pond', 'pool', 'river', 'ocean', 'garden', 'rain', 'cloud', 'leaf',
  'feather', 'string bean', 'peas', 'onion', 'potato', 'asparagus', 'peanut', 'bread', 'steak',
  'marker', 'matches', 'pliers', 'saw', 'screwdriver', 'drill', 'rake', 'vase', 'cup',
]);

export const FUN_QUICKDRAW_CATEGORIES: readonly string[] = QUICKDRAW_ALL_CATEGORIES.filter(
  (cat) => !BORING_QUICKDRAW_CATEGORIES.has(cat)
);

const FUN_SET = new Set(FUN_QUICKDRAW_CATEGORIES);
const ALL_SET = new Set(QUICKDRAW_ALL_CATEGORIES);

export interface QuickDrawComboPrompt {
  text: string;
  categories: string[];
}

export const QUICKDRAW_COMBO_PROMPTS: readonly QuickDrawComboPrompt[] = [
  // Classic paired objects & scenes
  { text: 'Campfire & tent', categories: ['campfire', 'tent'] },
  { text: 'Castle & dragon', categories: ['castle', 'dragon'] },
  { text: 'Lighthouse & sailboat', categories: ['lighthouse', 'sailboat'] },
  { text: 'Birthday cake & candle', categories: ['birthday cake', 'candle'] },
  { text: 'Toothbrush & toothpaste', categories: ['toothbrush', 'toothpaste'] },
  { text: 'Sun & rainbow', categories: ['sun', 'rainbow'] },
  { text: 'Coffee cup & donut', categories: ['coffee cup', 'donut'] },
  { text: 'Moon & flying saucer', categories: ['moon', 'flying saucer'] },
  { text: 'Submarine & whale', categories: ['submarine', 'whale'] },
  { text: 'Shark & diving board', categories: ['shark', 'diving board'] },
  { text: 'Firetruck & fire hydrant', categories: ['firetruck', 'fire hydrant'] },
  { text: 'Train & bridge', categories: ['train', 'bridge'] },
  { text: 'Tornado & barn', categories: ['tornado', 'barn'] },
  { text: 'Skull & sword', categories: ['skull', 'sword'] },
  { text: 'Crown & diamond', categories: ['crown', 'diamond'] },
  { text: 'Guitar & microphone', categories: ['guitar', 'microphone'] },
  { text: 'Bee & flower', categories: ['bee', 'flower'] },
  { text: 'Owl & moon', categories: ['owl', 'moon'] },
  { text: 'Beach & palm tree', categories: ['beach', 'palm tree'] },
  { text: 'Snowman & snowflake', categories: ['snowman', 'snowflake'] },
  { text: 'Compass & binoculars', categories: ['compass', 'binoculars'] },
  { text: 'Hammer & anvil', categories: ['hammer', 'anvil'] },
  { text: 'Pizza & wine glass', categories: ['pizza', 'wine glass'] },
  { text: 'Spider & hourglass', categories: ['spider', 'hourglass'] },
  { text: 'Cactus & camel', categories: ['cactus', 'camel'] },
  { text: 'Castle & cannon', categories: ['castle', 'cannon'] },
  { text: 'Rainbow & unicorn? Nope, rainbow & horse', categories: ['rainbow', 'horse'] },
  { text: 'Angel & harp', categories: ['angel', 'harp'] },
  { text: 'Tractor & barn', categories: ['tractor', 'barn'] },
  { text: 'Key & jail', categories: ['key', 'jail'] },
  { text: 'Police car & stop sign', categories: ['police car', 'stop sign'] },
  { text: 'Ambulance & hospital', categories: ['ambulance', 'hospital'] },
  { text: 'Camera & suitcase', categories: ['camera', 'suitcase'] },
  { text: 'Teapot & cookie', categories: ['teapot', 'cookie'] },
  { text: 'Hot dog & baseball bat', categories: ['hot dog', 'baseball bat'] },
  { text: 'Hamburger & popsicle', categories: ['hamburger', 'popsicle'] },
  { text: 'Broom & mushroom', categories: ['broom', 'mushroom'] },
  { text: 'Candle & lantern', categories: ['candle', 'lantern'] },
  { text: 'Paintbrush & paint can', categories: ['paintbrush', 'paint can'] },
  { text: 'Canoe & mountain', categories: ['canoe', 'mountain'] },
  { text: 'Helmet & motorbike', categories: ['helmet', 'motorbike'] },
  { text: 'Fish & snorkel', categories: ['fish', 'snorkel'] },
  { text: 'Butterfly & strawberry', categories: ['butterfly', 'strawberry'] },
  { text: 'Apple & worm? Nope, apple & ant', categories: ['apple', 'ant'] },
  // Playful character + object combos
  { text: 'Cat on a skateboard', categories: ['cat', 'skateboard'] },
  { text: 'Penguin with an umbrella', categories: ['penguin', 'umbrella'] },
  { text: 'Octopus playing guitar', categories: ['octopus', 'guitar'] },
  { text: 'Dragon eating pizza', categories: ['dragon', 'pizza'] },
  { text: 'Bear riding a bicycle', categories: ['bear', 'bicycle'] },
  { text: 'Shark in a hot tub', categories: ['shark', 'hot tub'] },
  { text: 'Frog wearing a crown', categories: ['frog', 'crown'] },
  { text: 'Flamingo on a roller coaster', categories: ['flamingo', 'roller coaster'] },
  { text: 'Dog driving a school bus', categories: ['dog', 'school bus'] },
  { text: 'Elephant in a hot air balloon', categories: ['elephant', 'hot air balloon'] },
  { text: 'Panda playing drums', categories: ['panda', 'drums'] },
  { text: 'Crab holding a sword', categories: ['crab', 'sword'] },
  { text: 'Pig with a parachute', categories: ['pig', 'parachute'] },
  { text: 'Cow in a flying saucer', categories: ['cow', 'flying saucer'] },
  { text: 'Monkey with a megaphone', categories: ['monkey', 'megaphone'] },
  { text: 'Kangaroo wearing a backpack', categories: ['kangaroo', 'backpack'] },
  { text: 'Duck in a bathtub', categories: ['duck', 'bathtub'] },
  { text: 'Raccoon eating a donut', categories: ['raccoon', 'donut'] },
  { text: 'Squirrel playing saxophone', categories: ['squirrel', 'saxophone'] },
  { text: 'Giraffe wearing a bowtie', categories: ['giraffe', 'bowtie'] },
  { text: 'Snowman eating ice cream', categories: ['snowman', 'ice cream'] },
  { text: 'Cactus wearing a hat', categories: ['cactus', 'hat'] },
  { text: 'Pineapple wearing eyeglasses', categories: ['pineapple', 'eyeglasses'] },
  { text: 'Tiger on a motorbike', categories: ['tiger', 'motorbike'] },
  { text: 'Snail racing a firetruck', categories: ['snail', 'firetruck'] },
  { text: 'Crocodile with a toothbrush', categories: ['crocodile', 'toothbrush'] },
  { text: 'Lion wearing headphones', categories: ['lion', 'headphones'] },
  { text: 'Mouse stealing birthday cake', categories: ['mouse', 'birthday cake'] },
  { text: 'Mermaid with a snorkel', categories: ['mermaid', 'snorkel'] },
  { text: 'Rabbit doing yoga', categories: ['rabbit', 'yoga'] },
  { text: 'Hedgehog holding a lollipop', categories: ['hedgehog', 'lollipop'] },
  { text: 'Lobster playing trumpet', categories: ['lobster', 'trumpet'] },
  { text: 'Dolphin jumping a rainbow', categories: ['dolphin', 'rainbow'] },
  { text: 'Zebra on rollerskates', categories: ['zebra', 'rollerskates'] },
  { text: 'Parrot with a telescope? Nope, binoculars', categories: ['parrot', 'binoculars'] },
  { text: 'Swan on a cruise ship', categories: ['swan', 'cruise ship'] },
  // 3-word combo scenes (drawn side-by-side)
  { text: 'Beach, palm tree & crab', categories: ['beach', 'palm tree', 'crab'] },
  { text: 'Campfire, tent & bear', categories: ['campfire', 'tent', 'bear'] },
  { text: 'Castle, dragon & crown', categories: ['castle', 'dragon', 'crown'] },
  { text: 'Cat, pizza & skateboard', categories: ['cat', 'pizza', 'skateboard'] },
  { text: 'Sun, rainbow & hot air balloon', categories: ['sun', 'rainbow', 'hot air balloon'] },
  { text: 'Moon, owl & lighthouse', categories: ['moon', 'owl', 'lighthouse'] },
  { text: 'Submarine, octopus & whale', categories: ['submarine', 'octopus', 'whale'] },
  { text: 'Guitar, drums & microphone', categories: ['guitar', 'drums', 'microphone'] },
  { text: 'Penguin, snowman & umbrella', categories: ['penguin', 'snowman', 'umbrella'] },
  { text: 'Skull, sword & sailboat', categories: ['skull', 'sword', 'sailboat'] },
  { text: 'Dog, bicycle & hydrant', categories: ['dog', 'bicycle', 'fire hydrant'] },
  { text: 'Apple, banana & strawberry', categories: ['apple', 'banana', 'strawberry'] },
  { text: 'Bee, butterfly & flower', categories: ['bee', 'butterfly', 'flower'] },
  { text: 'Airplane, helicopter & hot air balloon', categories: ['airplane', 'helicopter', 'hot air balloon'] },
].map((entry) => ({
  // Clean up playful placeholders into crisp Telestrations phrasing
  text: entry.text
    .replace('Rainbow & unicorn? Nope, rainbow & horse', 'Rainbow & horse')
    .replace('Apple & worm? Nope, apple & ant', 'Apple & ant')
    .replace('Parrot with a telescope? Nope, binoculars', 'Parrot with binoculars'),
  categories: entry.categories,
}));

export const QUICKDRAW_SYNONYMS: Record<string, string> = {
  puppy: 'dog',
  pup: 'dog',
  doggy: 'dog',
  hound: 'dog',
  kitty: 'cat',
  kitten: 'cat',
  feline: 'cat',
  bike: 'bicycle',
  cycle: 'bicycle',
  rocket: 'flying saucer',
  spaceship: 'flying saucer',
  ufo: 'flying saucer',
  alien: 'flying saucer',
  boat: 'sailboat',
  ship: 'cruise ship',
  yacht: 'sailboat',
  dino: 'dragon',
  dinosaur: 'dragon',
  trex: 'dragon',
  monster: 'dragon',
  glasses: 'eyeglasses',
  sunglasses: 'eyeglasses',
  specs: 'eyeglasses',
  bunny: 'rabbit',
  hare: 'rabbit',
  turtle: 'sea turtle',
  tortoise: 'sea turtle',
  burger: 'hamburger',
  cheeseburger: 'hamburger',
  cupcake: 'cake',
  muffin: 'cake',
  plane: 'airplane',
  jet: 'airplane',
  chopper: 'helicopter',
  heli: 'helicopter',
  fireengine: 'firetruck',
  bonfire: 'campfire',
  fire: 'campfire',
  flame: 'candle',
  ghost: 'angel',
  pirate: 'sword',
  dagger: 'sword',
  blade: 'sword',
  king: 'crown',
  queen: 'crown',
  prince: 'crown',
  princess: 'crown',
  volcano: 'mountain',
  hill: 'mountain',
  peak: 'mountain',
  sandcastle: 'castle',
  fort: 'castle',
  tower: 'castle',
  igloo: 'tent',
  teepee: 'tent',
  camping: 'tent',
  kite: 'parachute',
  glider: 'parachute',
  ferris: 'roller coaster',
  coaster: 'roller coaster',
  treehouse: 'tree',
  pine: 'tree',
  evergreen: 'tree',
  forest: 'tree',
  doghouse: 'house',
  home: 'house',
  cottage: 'house',
  cabin: 'house',
  scarecrow: 'hat',
  cap: 'hat',
  beanie: 'hat',
  snow: 'snowman',
  frosty: 'snowman',
  taco: 'sandwich',
  sub: 'sandwich',
  guitarist: 'guitar',
  ukulele: 'guitar',
  drummer: 'drums',
  drum: 'drums',
  musician: 'saxophone',
  sax: 'saxophone',
  trumpetplayer: 'trumpet',
  horn: 'trumpet',
  phone: 'telephone',
  cellphone: 'cell phone',
  smartphone: 'cell phone',
  mobile: 'cell phone',
  tv: 'television',
  telly: 'television',
  pc: 'computer',
  macbook: 'laptop',
  coffee: 'coffee cup',
  tea: 'teapot',
  cocoa: 'mug',
  donut: 'donut',
  doughnut: 'donut',
  bagel: 'donut',
  icecream: 'ice cream',
  gelato: 'ice cream',
  sundae: 'ice cream',
  cone: 'ice cream',
  hotdog: 'hot dog',
  wiener: 'hot dog',
  hydrant: 'fire hydrant',
  motorcycle: 'motorbike',
  moped: 'motorbike',
  scooter: 'motorbike',
  pickup: 'pickup truck',
  semi: 'truck',
  lorry: 'truck',
  auto: 'car',
  sedan: 'car',
  taxi: 'car',
  cab: 'car',
  bus: 'bus',
  schoolbus: 'school bus',
  locomotive: 'train',
  choochoo: 'train',
  balloon: 'hot air balloon',
  blimp: 'hot air balloon',
  soccer: 'soccer ball',
  football: 'soccer ball',
  hoops: 'basketball',
  bball: 'basketball',
  racket: 'tennis racquet',
  teddy: 'teddy-bear',
  teddybear: 'teddy-bear',
  plush: 'teddy-bear',
  gem: 'diamond',
  jewel: 'diamond',
  ring: 'diamond',
  present: 'birthday cake',
  party: 'birthday cake',
  skeleton: 'skull',
  bone: 'skull',
  twister: 'tornado',
  cyclone: 'hurricane',
  storm: 'lightning',
  bolt: 'lightning',
  thunder: 'lightning',
  starfish: 'star',
  gator: 'crocodile',
  alligator: 'crocodile',
  croc: 'crocodile',
  rhino: 'rhinoceros',
  hippo: 'pig',
  dolphin: 'dolphin',
  whale: 'whale',
  kittycat: 'cat',
  rose: 'flower',
  daisy: 'flower',
  tulip: 'flower',
  palm: 'palm tree',
  coconut: 'palm tree',
  island: 'beach',
  sunny: 'sun',
  sunrise: 'sun',
  sunset: 'sun',
  crescent: 'moon',
  fullmoon: 'moon',
  eiffel: 'The Eiffel Tower',
  paris: 'The Eiffel Tower',
  monalisa: 'The Mona Lisa',
  greatwall: 'The Great Wall of China',
  skate: 'skateboard',
  skates: 'rollerskates',
  rollerblade: 'rollerskates',
  lamp: 'lantern',
  bulb: 'light bulb',
  lightbulb: 'light bulb',
  torch: 'flashlight',
  toad: 'frog',
  slug: 'snail',
  serpent: 'snake',
  cobra: 'snake',
  worm: 'snake',
  birdie: 'bird',
  eagle: 'bird',
  pigeon: 'bird',
  crow: 'bird',
  robin: 'bird',
  chicken: 'duck',
  ducky: 'duck',
  duckie: 'duck',
  duckling: 'duck',
  goose: 'swan',
  goldfish: 'fish',
  salmon: 'fish',
  trout: 'fish',
  jellyfish: 'octopus',
  squid: 'octopus',
  shrimp: 'lobster',
  crayfish: 'lobster',
  wasp: 'bee',
  bumblebee: 'bee',
  hornet: 'bee',
  moth: 'butterfly',
  bug: 'ant',
  insect: 'ant',
  tarantula: 'spider',
  mousey: 'mouse',
  rat: 'mouse',
  hamster: 'mouse',
  bearcub: 'bear',
  grizzly: 'bear',
  polar: 'bear',
  panda: 'panda',
  ape: 'monkey',
  gorilla: 'monkey',
  chimp: 'monkey',
  piggy: 'pig',
  hog: 'pig',
  bull: 'cow',
  calf: 'cow',
  pony: 'horse',
  stallion: 'horse',
  lamb: 'sheep',
  goat: 'sheep',
  kiddo: 'teddy-bear',
  wine: 'wine bottle',
  champagne: 'wine glass',
  watch: 'wristwatch',
  clock: 'clock',
  alarm: 'alarm clock',
  timer: 'hourglass',
  sandtimer: 'hourglass',
  pen: 'pencil',
  paintbrush: 'paintbrush',
  paint: 'paint can',
  brush: 'paintbrush',
  wrench: 'hammer',
  axe: 'axe',
  hatchet: 'axe',
  chop: 'axe',
  swordfish: 'sword',
  lighthouse: 'lighthouse',
  windmill: 'windmill',
  barn: 'barn',
  farm: 'barn',
  cathedral: 'church',
  chapel: 'church',
  prison: 'jail',
  city: 'skyscraper',
  building: 'skyscraper',
  towerblock: 'skyscraper',
};

const LABEL_OVERRIDES: Record<string, string> = {
  'firetruck': 'Fire truck',
  'rollerskate': 'Roller skates',
  'rollerskates': 'Roller skates',
  'teddy-bear': 'Teddy bear',
  'see saw': 'Seesaw',
  'cell phone': 'Cell phone',
  'coffee cup': 'Coffee cup',
  'hot air balloon': 'Hot air balloon',
  'hot dog': 'Hot dog',
  'hot tub': 'Hot tub',
  'ice cream': 'Ice cream',
  'birthday cake': 'Birthday cake',
  'diving board': 'Diving board',
  'fire hydrant': 'Fire hydrant',
  'flying saucer': 'Flying saucer',
  'flip flops': 'Flip flops',
  'golf club': 'Golf club',
  'hockey puck': 'Hockey puck',
  'hockey stick': 'Hockey stick',
  'house plant': 'House plant',
  'light bulb': 'Light bulb',
  'palm tree': 'Palm tree',
  'pickup truck': 'Pickup truck',
  'police car': 'Police car',
  'remote control': 'Remote control',
  'roller coaster': 'Roller coaster',
  'school bus': 'School bus',
  'sea turtle': 'Sea turtle',
  'smiley face': 'Smiley face',
  'soccer ball': 'Soccer ball',
  'stop sign': 'Stop sign',
  'swing set': 'Swing set',
  'tennis racquet': 'Tennis racquet',
  'traffic light': 'Traffic light',
  'wine bottle': 'Wine bottle',
  'wine glass': 'Wine glass',
  'aircraft carrier': 'Aircraft carrier',
  'alarm clock': 'Alarm clock',
  'baseball bat': 'Baseball bat',
  'cruise ship': 'Cruise ship',
  'garden hose': 'Garden hose',
  'paint can': 'Paint can',
  'The Eiffel Tower': 'The Eiffel Tower',
  'The Great Wall of China': 'The Great Wall of China',
  'The Mona Lisa': 'The Mona Lisa',
};

export function formatQuickDrawLabel(cat: string): string {
  if (LABEL_OVERRIDES[cat]) return LABEL_OVERRIDES[cat];
  const cleaned = cat.replace(/-/g, ' ');
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

const COMBO_LOOKUP = new Map<string, string[]>(
  QUICKDRAW_COMBO_PROMPTS.map((c) => [c.text.toLowerCase().trim(), c.categories])
);

// Common multi-object concepts whose literal words are outside Quick Draw's vocabulary.
const SEMANTIC_SCENES: ReadonlyArray<{ pattern: RegExp; categories: string[] }> = [
  { pattern: /^wizard of oz$/, categories: ['tornado','house','rainbow'] },
  { pattern: /^rainbow bridge$/, categories: ['rainbow','bridge'] },
  { pattern: /^snow angel$/, categories: ['snowman','angel'] },
  { pattern: /^stargazing$/, categories: ['star','moon'] },
  { pattern: /^starry night$/, categories: ['star','moon'] },
  { pattern: /^camping trip$/, categories: ['tent','campfire'] },
  { pattern: /^rubber duck(?:y|ie)?$/, categories: ['duck'] },
  { pattern: /^traffic jam$/, categories: ['car','traffic light','truck'] },
];
const FUN_BY_LOWER = new Map<string, string>(
  FUN_QUICKDRAW_CATEGORIES.map((c) => [c.toLowerCase(), c])
);

const MULTI_WORD_PHRASES: Array<{ lower: string; cat: string; regex: RegExp }> = [
  // Include multi-word fun categories first (longest first)
  ...FUN_QUICKDRAW_CATEGORIES.filter((c) => c.includes(' ') || c.includes('-'))
    .map((cat) => {
      const lower = cat.toLowerCase().replace(/-/g, ' ');
      return {
        lower,
        cat,
        regex: new RegExp(`\\b${lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'),
      };
    }),
  // Multi-word synonyms
  { lower: 'fire engine', cat: 'firetruck', regex: /\bfire engine\b/gi },
  { lower: 'fire truck', cat: 'firetruck', regex: /\bfire truck\b/gi },
  { lower: 'ferris wheel', cat: 'roller coaster', regex: /\bferris wheel\b/gi },
  { lower: 'teddy bear', cat: 'teddy-bear', regex: /\bteddy bear\b/gi },
  { lower: 'hotdog', cat: 'hot dog', regex: /\bhotdog\b/gi },
  { lower: 'eiffel tower', cat: 'The Eiffel Tower', regex: /\beiffel tower\b/gi },
  { lower: 'mona lisa', cat: 'The Mona Lisa', regex: /\bmona lisa\b/gi },
  { lower: 'great wall', cat: 'The Great Wall of China', regex: /\bgreat wall(?: of china)?\b/gi },
  { lower: 'roller skates', cat: 'rollerskates', regex: /\broller skates\b/gi },
  { lower: 'schoolbus', cat: 'school bus', regex: /\bschoolbus\b/gi },
  { lower: 't rex', cat: 'dragon', regex: /\bt[\s-]?rex\b/gi },
].sort((a, b) => b.lower.length - a.lower.length);

function singularize(word: string): string[] {
  const out = [word];
  if (word.endsWith('ies') && word.length > 4) {
    out.push(word.slice(0, -3) + 'y');
  }
  if (word.endsWith('es') && word.length > 3) {
    out.push(word.slice(0, -2));
  }
  if (word.endsWith('s') && word.length > 2) {
    out.push(word.slice(0, -1));
  }
  return out;
}

function levenshtein(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

const STOP_WORDS = new Set([
  'the', 'and', 'with', 'for', 'from', 'into', 'onto', 'over', 'under', 'near', 'next',
  'riding', 'eating', 'holding', 'wearing', 'playing', 'driving', 'stealing', 'racing',
  'jumping', 'flying', 'swimming', 'walking', 'cute', 'big', 'tiny', 'little', 'giant',
  'spooky', 'happy', 'funny', 'red', 'blue', 'green', 'yellow', 'pink', 'purple', 'orange',
  'black', 'white', 'doing', 'like', 'very', 'some', 'that', 'this', 'your', 'just',
]);

export function matchQuickDrawCategories(inputText: string, maxCount = 3): string[] {
  const raw = String(inputText ?? '').trim();
  if (!raw) return [];
  const lowerRaw = raw.toLowerCase();

  // 1. Exact combo prompt lookup
  const exactCombo = COMBO_LOOKUP.get(lowerRaw);
  if (exactCombo) {
    return exactCombo.slice(0, maxCount);
  }

  const scene=SEMANTIC_SCENES.find(s=>s.pattern.test(lowerRaw.replace(/[.!?]+$/,'')));
  if(scene) return scene.categories.filter(c=>FUN_SET.has(c)).slice(0,maxCount);

  // 2. Exact single fun category lookup
  const exactSingle = FUN_BY_LOWER.get(lowerRaw);
  if (exactSingle) return [exactSingle];

  // 3. Extract multi-word phrases & single tokens in left-to-right order
  const normalized = lowerRaw.replace(/[-_]/g, ' ').replace(/[^a-z0-9\s&]/g, ' ');
  const found: Array<{ pos: number; cat: string }> = [];
  const usedRanges: Array<[number, number]> = [];

  const overlaps = (start: number, end: number) =>
    usedRanges.some(([s, e]) => start < e && end > s);

  for (const phrase of MULTI_WORD_PHRASES) {
    phrase.regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = phrase.regex.exec(normalized)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (!overlaps(start, end) && FUN_SET.has(phrase.cat)) {
        usedRanges.push([start, end]);
        found.push({ pos: start, cat: phrase.cat });
      }
    }
  }

  // Single token scan
  const tokenRe = /[a-z0-9]+/g;
  let tm: RegExpExecArray | null;
  while ((tm = tokenRe.exec(normalized)) !== null) {
    const start = tm.index;
    const end = start + tm[0].length;
    if (overlaps(start, end)) continue;
    const word = tm[0];
    if (word.length < 2 || STOP_WORDS.has(word)) continue;

    let matched: string | undefined;
    for (const candidate of singularize(word)) {
      if (FUN_SET.has(candidate)) {
        matched = candidate;
        break;
      }
      const byLower = FUN_BY_LOWER.get(candidate);
      if (byLower) {
        matched = byLower;
        break;
      }
      const syn = QUICKDRAW_SYNONYMS[candidate];
      if (syn && FUN_SET.has(syn)) {
        matched = syn;
        break;
      }
    }
    if (matched) {
      usedRanges.push([start, end]);
      found.push({ pos: start, cat: matched });
    }
  }

  if (found.length > 0) {
    found.sort((a, b) => a.pos - b.pos);
    const deduped: string[] = [];
    for (const f of found) {
      if (!deduped.includes(f.cat)) deduped.push(f.cat);
      if (deduped.length >= maxCount) break;
    }
    return deduped;
  }

  // 4. Light fuzzy edit-distance fallback against single-word FUN categories
  const tokens = normalized.split(/\s+/).filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
  const fuzzyHits: string[] = [];
  for (const tok of tokens) {
    const maxDist = tok.length >= 7 ? 2 : 1;
    let bestCat: string | null = null;
    let bestDist = maxDist + 1;
    let tied = false;
    for (const cat of FUN_QUICKDRAW_CATEGORIES) {
      if (cat.includes(' ')) continue;
      const d = levenshtein(tok, cat.toLowerCase());
      if (d < bestDist) {
        bestDist = d;
        bestCat = cat; tied = false;
      } else if (d === bestDist) tied = true;
    }
    if (bestCat && !tied && !fuzzyHits.includes(bestCat)) {
      fuzzyHits.push(bestCat);
      if (fuzzyHits.length >= maxCount) break;
    }
  }
  return fuzzyHits;
}

export function isValidQuickDrawCategory(cat: string): boolean {
  return ALL_SET.has(cat);
}
