// Word lists, questions and prompts for the talk-and-vote party games (lib/parlor.js).

// Odd One Out: everyone but the odd one out sees the word; the odd one out only sees the category.
const ODD_CATEGORIES = {
  Food: ['pizza', 'sushi', 'burger', 'adobo', 'ice cream', 'spaghetti', 'pancake', 'taco', 'fried chicken', 'halo-halo', 'lumpia', 'donut'],
  Animals: ['elephant', 'penguin', 'giraffe', 'shark', 'kangaroo', 'owl', 'octopus', 'monkey', 'crocodile', 'horse', 'carabao', 'snake'],
  Places: ['beach', 'hospital', 'airport', 'school', 'mall', 'church', 'gym', 'cinema', 'library', 'zoo', 'market', 'jail'],
  Jobs: ['doctor', 'chef', 'pilot', 'teacher', 'firefighter', 'farmer', 'police officer', 'dentist', 'singer', 'astronaut', 'barber', 'nurse'],
  Sports: ['basketball', 'swimming', 'boxing', 'tennis', 'volleyball', 'soccer', 'chess', 'badminton', 'golf', 'bowling', 'surfing', 'billiards'],
  'Things at home': ['refrigerator', 'sofa', 'toothbrush', 'television', 'bed', 'mirror', 'electric fan', 'rice cooker', 'broom', 'pillow', 'toilet', 'window'],
  Celebrations: ['birthday', 'wedding', 'Christmas', 'Halloween', 'New Year', 'graduation', 'fiesta', "Valentine's Day", 'baby shower', 'reunion'],
  Transport: ['jeepney', 'airplane', 'bicycle', 'train', 'ship', 'tricycle', 'helicopter', 'motorcycle', 'taxi', 'submarine', 'skateboard', 'hot air balloon'],
  Fantasy: ['dragon', 'vampire', 'superhero', 'wizard', 'zombie', 'mermaid', 'robot', 'ghost', 'alien', 'pirate', 'fairy', 'giant'],
  'Body parts': ['elbow', 'nose', 'knee', 'tongue', 'eyebrow', 'ankle', 'shoulder', 'belly button', 'thumb', 'ear', 'chin', 'toenail'],
  Drinks: ['coffee', 'milk tea', 'water', 'beer', 'orange juice', 'hot chocolate', 'soda', 'coconut water', 'smoothie', 'tea', 'wine', 'milk'],
  Music: ['guitar', 'piano', 'drums', 'violin', 'karaoke', 'trumpet', 'DJ', 'concert', 'microphone', 'choir', 'ukulele', 'headphones'],
  'At the office': ['printer', 'stapler', 'meeting', 'boss', 'laptop', 'coffee break', 'payday', 'deadline', 'elevator', 'email', 'whiteboard', 'overtime'],
  Weather: ['typhoon', 'rainbow', 'snow', 'heatwave', 'thunder', 'fog', 'drizzle', 'tornado', 'sunset', 'hail', 'flood', 'breeze'],
};

// Fib Finder: real but surprising answers. `alt` lists other spellings accepted as the truth;
// `decoys` fill in when too few players write a fib.
const FIB_QUESTIONS = [
  { q: 'A group of flamingos is called a ____.', a: 'flamboyance', decoys: ['parade', 'blush'] },
  { q: 'The national animal of Scotland is the ____.', a: 'unicorn', decoys: ['red deer', 'golden eagle'] },
  { q: 'An octopus has ____ hearts.', a: 'three', alt: ['3'], decoys: ['two', 'eight'] },
  { q: 'The dot over a lowercase "i" is called a ____.', a: 'tittle', decoys: ['jot', 'speck'] },
  { q: 'A group of crows is called a ____.', a: 'murder', decoys: ['gossip', 'storm'] },
  { q: 'The plastic tip at the end of a shoelace is called an ____.', a: 'aglet', decoys: ['eyelet', 'ferrule'] },
  { q: 'Wombat poop is shaped like ____.', a: 'cubes', alt: ['cube', 'a cube', 'squares'], decoys: ['stars', 'pyramids'] },
  { q: "The world's largest desert is ____.", a: 'Antarctica', decoys: ['the Sahara', 'the Gobi'] },
  { q: 'In 1923, jockey Frank Hayes won a horse race even though he was ____.', a: 'dead', decoys: ['asleep', 'blindfolded'] },
  { q: 'Before it was called Google, the search engine was named ____.', a: 'BackRub', alt: ['back rub'], decoys: ['Googol', 'SearchPal'] },
  { q: 'The # symbol is officially called an ____.', a: 'octothorpe', decoys: ['octagram', 'crosshatch'] },
  { q: 'A group of owls is called a ____.', a: 'parliament', decoys: ['council', 'wisdom'] },
  { q: 'Cleopatra lived closer in time to the Moon landing than to the building of the ____.', a: 'Great Pyramid', alt: ['pyramids', 'great pyramid of giza', 'pyramid'], decoys: ['Colosseum', 'Great Wall'] },
  { q: 'Honey found in ancient Egyptian tombs was still ____.', a: 'edible', decoys: ['glowing', 'liquid gold'] },
  { q: 'Jonathan, one of the oldest known living land animals, is a ____.', a: 'tortoise', alt: ['turtle', 'giant tortoise'], decoys: ['parrot', 'crocodile'] },
  { q: 'Sea otters hold ____ while they sleep so they do not drift apart.', a: 'hands', alt: ['paws'], decoys: ['seaweed', 'rocks'] },
  { q: 'The inventor of the Pringles can had some of his ashes buried in ____.', a: 'a Pringles can', alt: ['pringles can'], decoys: ['a chip bag', 'a potato field'] },
  { q: 'The national sport of the Philippines is ____.', a: 'arnis', alt: ['eskrima', 'kali'], decoys: ['sipa', 'basketball'] },
  { q: 'The national tree of the Philippines is the ____.', a: 'narra', decoys: ['molave', 'acacia'] },
  { q: 'The yo-yo was made popular in the United States by Filipino-American ____.', a: 'Pedro Flores', decoys: ['Jose Rizal', 'Juan Luna'] },
  { q: 'A group of porcupines is called a ____.', a: 'prickle', decoys: ['needle', 'pinch'] },
  { q: 'Butterflies taste things with their ____.', a: 'feet', alt: ['legs'], decoys: ['wings', 'antennae'] },
  { q: "A shrimp's heart is in its ____.", a: 'head', decoys: ['tail', 'shell'] },
  { q: 'The only letter that does not appear in any U.S. state name is ____.', a: 'Q', decoys: ['X', 'Z'] },
  { q: 'On Venus, a single day is longer than a Venus ____.', a: 'year', decoys: ['month', 'week'] },
  { q: 'The Mona Lisa has no visible ____.', a: 'eyebrows', alt: ['eyebrow', 'brows'], decoys: ['ears', 'shadow'] },
  { q: 'The shortest war in history lasted about 38 ____.', a: 'minutes', decoys: ['hours', 'seconds'] },
  { q: 'In Switzerland it is illegal to own just one ____.', a: 'guinea pig', alt: ['guinea pigs'], decoys: ['cow', 'goldfish'] },
  { q: 'Peanuts are not nuts. They are ____.', a: 'legumes', alt: ['legume', 'beans'], decoys: ['seeds', 'roots'] },
  { q: 'The oldest known written recipe is for ____.', a: 'beer', decoys: ['bread', 'soup'] },
  { q: 'Mickey Mouse\'s voice actor married the voice actor of ____.', a: 'Minnie Mouse', alt: ['minnie'], decoys: ['Daisy Duck', 'Goofy'] },
  { q: 'Koalas can sleep up to ____ hours a day.', a: '22', alt: ['twenty two', 'twenty-two'], decoys: ['14', '18'] },
  { q: 'The first oranges were not orange. They were ____.', a: 'green', decoys: ['yellow', 'purple'] },
  { q: 'In the 1830s, ketchup was sold as a ____.', a: 'medicine', alt: ['cure'], decoys: ['hair dye', 'paint'] },
  { q: 'Lobster was once seen as cheap food fit only for ____.', a: 'prisoners', alt: ['prison', 'inmates', 'servants'], decoys: ['pigs', 'sailors'] },
  { q: 'An ostrich\'s eye is bigger than its ____.', a: 'brain', decoys: ['heart', 'egg'] },
  { q: 'Hot water sometimes freezing faster than cold water is called the ____ effect.', a: 'Mpemba', decoys: ['Leidenfrost', 'Coriolis'] },
  { q: 'Bubble wrap was first invented to be sold as ____.', a: 'wallpaper', decoys: ['insulation', 'packing tape'] },
  { q: 'Play-Doh was first sold as a ____.', a: 'wallpaper cleaner', alt: ['cleaner'], decoys: ['soap', 'glue'] },
  { q: 'The sandwich is named after an English ____.', a: 'earl', alt: ['earl of sandwich'], decoys: ['baker', 'king'] },
  { q: 'Jeepneys were first built from leftover U.S. ____ jeeps.', a: 'military', alt: ['army', 'war', 'world war ii'], decoys: ['farm', 'postal'] },
  { q: 'The Philippines is made up of more than ____ islands.', a: '7,000', alt: ['7000', 'seven thousand', '7641', '7,641'], decoys: ['3,000', '12,000'] },
  { q: 'Pineapples take about ____ years to grow.', a: 'two', alt: ['2'], decoys: ['five', 'ten'] },
  { q: 'A group of jellyfish is called a ____.', a: 'smack', alt: ['bloom'], decoys: ['wobble', 'jiggle'] },
  { q: 'Scotland has over 400 words for ____.', a: 'snow', decoys: ['rain', 'whisky'] },
  { q: 'Before alarm clocks, some people paid a "knocker-upper" to ____.', a: 'tap on their windows', alt: ['knock on windows', 'wake them up', 'knock on their window'], decoys: ['ring a bell outside', 'sing at their door'] },
  { q: 'The tiny pocket inside the front pocket of jeans was first made for ____.', a: 'pocket watches', alt: ['watches', 'a pocket watch'], decoys: ['coins', 'matches'] },
  { q: 'A baby puffin is called a ____.', a: 'puffling', decoys: ['pufflet', 'chickling'] },
  { q: 'The fear of long words is called hippopotomonstro____phobia.', a: 'sesquippedalio', decoys: ['logolongo', 'vocabulo'] },
  { q: 'Cows have best friends and get ____ when separated.', a: 'stressed', alt: ['sad', 'anxious', 'upset'], decoys: ['hungry', 'louder'] },
  { q: 'Bananas are radioactive because they contain ____.', a: 'potassium', decoys: ['uranium', 'iron'] },
  { q: 'Cut grapes can make sparks when they are heated in a ____.', a: 'microwave', decoys: ['toaster', 'fryer'] },
];

// Hive Mind: score by writing what most people write.
const HIVE_PROMPTS = [
  'Name a pizza topping', 'Name a color', 'Name a yellow fruit', 'Name a superhero', 'Something you find in a kitchen', 'An animal at the zoo',
  'A Filipino breakfast food', 'Something you bring to the beach', 'A number from 1 to 10', 'A month of the year', 'A car brand', 'A social media app',
  'A sport played with a ball', 'Something that is cold', 'A famous scientist', 'A planet', 'A dog breed', 'Something you do every morning',
  'A kind of weather', 'A fast food restaurant', 'A word that rhymes with "cat"', 'A vegetable', 'Something with wheels', 'Something in a classroom',
  'A job', 'A holiday', 'A dessert', 'A musical instrument', 'Something in your wallet', 'A country in Asia', 'A shape', 'An ice cream flavor',
  'Something round', 'A drink at a party', 'A bird', 'A type of shoe', 'A hobby', 'A school subject', 'Something you plug in', 'A party game',
  'An insect', 'A sea creature', 'A fruit', 'Something you put on bread', 'A famous city', 'A cartoon character', 'A day of the week',
  'Something you see at Christmas', 'Something scary', 'A name for a dog', 'A snack food', 'Something in the sky', 'An emoji', 'A video game',
  'Something you find in a bathroom', 'A pet', 'A Disney movie', 'A fruit that is red', 'A sound an animal makes', 'Something in a purse or bag',
];

// Who Said That? personal questions.
const WHO_QUESTIONS = [
  "What's a food you secretly can't stand?", "What's your go-to karaoke song?", 'Describe your dream vacation in a few words.',
  "What's the first thing you'd buy if you won the lottery?", "What's the weirdest thing you've ever eaten?", "What's your hidden talent?",
  'Which celebrity would you want as your best friend?', 'What did you want to be when you were a kid?', "What's your biggest pet peeve?",
  'Which superpower would you pick?', "What's a movie you could watch forever?", "What's your guilty-pleasure snack?",
  'If you were an animal, what would you be?', "What's the first thing you do in the morning?", "What's a skill you wish you had?",
  "What's the worst gift you ever got?", 'What would your last meal be?', "What's your dream job?", "What's something you're scared of?",
  "What's the best advice you ever got?", "What's your favorite way to waste time?", 'Describe yourself in three words.',
  "What's a smell you love?", "What's your most-used emoji?", 'Which fictional world would you live in?', "What's a weird habit you have?",
  "What's the strangest dream you remember?", 'Where would you go right now if you could teleport?', "What's your comfort food?",
  'What would you name a pet dragon?', "What's a hobby you tried and quit?", 'Who is your favorite cartoon character?',
  "What's your go-to excuse for being late?", "What's the best thing you've ever cooked?", "What's a song you'd never admit you like?",
  "What's the most useless thing you own?", 'What would your autobiography be called?', "What's the worst haircut you ever had?",
];

// Caption It: built-in scenes when the host has not added pictures.
const CAPTION_SCENES = [
  { e: ['🐈', '💻'], bg: '#2f6fc0' }, { e: ['🦆', '🎩'], bg: '#16a085' }, { e: ['🐕', '🛹'], bg: '#e67e22' }, { e: ['👵', '🏍️'], bg: '#8e44ad' },
  { e: ['🐸', '☕'], bg: '#27ae60' }, { e: ['🦖', '🎂'], bg: '#c0392b' }, { e: ['🐧', '🏖️'], bg: '#2980b9' }, { e: ['🤖', '💔'], bg: '#34495e' },
  { e: ['🐒', '🍌', '📱'], bg: '#d35400' }, { e: ['👽', '🍔'], bg: '#1abc9c' }, { e: ['🐔', '🚗'], bg: '#f39c12' }, { e: ['🧛', '🌞'], bg: '#e74c3c' },
  { e: ['🐻', '🎤'], bg: '#9b59b6' }, { e: ['🦈', '🛟'], bg: '#0e6f8e' }, { e: ['🐌', '🏁'], bg: '#2c3e50' }, { e: ['👨‍🍳', '🔥', '🍳'], bg: '#c0392b' },
  { e: ['🐢', '🚀'], bg: '#2f3640' }, { e: ['🐙', '🎹'], bg: '#6c5ce7' }, { e: ['🧟', '💼'], bg: '#4a6741' }, { e: ['🐄', '🛸'], bg: '#192a56' },
  { e: ['🦉', '📚', '😴'], bg: '#5d4037' }, { e: ['🐶', '👑'], bg: '#b8860b' }, { e: ['👻', '🧹'], bg: '#57606f' }, { e: ['🐹', '🏋️'], bg: '#e17055' },
  { e: ['🦒', '🧣'], bg: '#00b894' }, { e: ['🐟', '🚲'], bg: '#0984e3' }, { e: ['🧙', '📱'], bg: '#4834d4' }, { e: ['🐼', '🍜'], bg: '#30336b' },
  { e: ['🦀', '✂️', '💇'], bg: '#eb4d4b' }, { e: ['🐓', '⏰', '😡'], bg: '#f0932b' }, { e: ['🦄', '🚜'], bg: '#be2edd' }, { e: ['🐊', '🦷', '🪥'], bg: '#218c74' },
];

// Draw & Pass: ideas for the first line when a player cannot think of one.
const TELEPHONE_IDEAS = [
  'a cat running for president', 'grandma on a skateboard', 'a shark at the dentist', 'a robot falling in love', 'a jeepney flying to the moon',
  'a dog doing homework', 'a ghost afraid of the dark', 'a chicken crossing the road on stilts', 'a wizard stuck in traffic', 'a fish riding a bicycle',
  'an alien eating halo-halo', 'a snowman in the desert', 'a pirate at a karaoke bar', 'a giraffe with a sore throat', 'a vampire at the beach',
  'a baby driving a bus', 'a cow on a trampoline', 'a dragon roasting marshmallows', 'a penguin selling ice cream', 'a superhero doing laundry',
  'a monkey stealing a phone', 'an octopus playing drums', 'a carabao in a fashion show', 'a turtle winning a race', 'a pizza delivery to Mars',
  'a mermaid at the gym', 'a zombie on a first date', 'a lion getting a haircut', 'a snail in a hurry', 'a teacher sleeping in class',
  'a frog prince waiting for a kiss', 'a tiny elephant in a teacup', 'a duck in a business meeting', 'a bear stuck in a phone booth',
];

module.exports = { ODD_CATEGORIES, FIB_QUESTIONS, HIVE_PROMPTS, WHO_QUESTIONS, CAPTION_SCENES, TELEPHONE_IDEAS };
