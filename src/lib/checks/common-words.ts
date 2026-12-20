/**
 * Words a reader does not notice coming round again, so the repetition check skips them.
 * Everyday endings (-s, -ed, -ing, -er, -ly) are taken off first, and words under four letters are never checked.
 */
const WORDS = `
about above across actually after afternoon again against ahead almost alone along already also although always
among another answer anybody anyone anything anyway anywhere apart around arrive asleep awake away
back barely beautiful became because become been before began begin begun behind being believe below beneath beside
best better between beyond birthday black blood blue board body book both bottom bought bowl boy bread break breath
breathe bring broke broken brother brought brown build built business busy
call came cannot care carry catch caught certain chair chance change child children choose chose city clean clear
climb close cloth coat cold colour color come corner could count country couple course cover cross crowd
dark daughter days dead deal dear death decide deep different dinner doing done door doubt down
draw dream dress drew drink drive drop drove drunk during
each early easy eight either else empty enough even evening ever every everybody everyone everything everywhere exactly
except expect eyes
face fact fall family far fast father fear feel feet fell felt field fight figure fill final find fine finger finish
fire first five floor follow food foot forget forgot forward found four free fresh friend from front full funny
gave gentle girl give given glad glance glass goes going gone gonna good goodbye gotta grass great green grew grey gray
ground group grow guess
hair half hall hand hang happen happy hard hardly hate have head hear heard heart heavy held hello
help here hers herself high hill himself hold home hope hour house however hundred hung hurt husband
inside instead into itself
just keep kept kill kind kitchen knee knew know known
lady laid land large last late laugh lead lean learn least leave left less letter life lift light like likely line
listen little live long look lose lost loud love lower
made make many matter maybe mean meant meet might mile mind minute miss moment money month more morning most mother mouth
move much myself
name narrow near nearly neck need neither never next nice night nine nobody nodded none noise nose nothing notice now
nowhere number
offer often okay once only open other others ourselves outside over
page pain pair paper part pass past path perhaps person phone pick picture piece place plain plan play please point poor
possible pretty probably promise pull push put
question quick quiet quite
rain raise rather reach read ready real really reason remember rest return rich ride right ring rise river road rock room
rose rough round rush
same said sang sat save says scared school seat second seem seen self sell sense sent serve seven shake shall shape share sharp
shirt shoe shook short should shoulder shout show shut sick side sigh sight silence silent
simple since sing single sister sit six skin sky sleep slept slid slight slow small smell smile snow soft sold some somebody
somehow someone something sometimes somewhere song soon sorry sort sound speak spend spent spoke stair stand star stare start stay
step still stood stop stopped store story straight strange street strong stuck such sudden sun suppose sure surprise sweet
swear swore
table take taken talk tall teeth tell ten than thank that their theirs them themselves then there these they
thick thin thing think third this those though thought thousand three threw through throw
tight time tiny tired today together told tomorrow tongue tonight took top touch toward towards town tree tried trouble true
trust truth try turn twenty twice two
under understand understood until upon upstairs downstairs used useful usual
very visit voice
wait wake walk wall want warm wash watch water wear week well went were what whatever when where which
while whisper white whole whose wide wife wild will wind window wish with within without woke woman women wonder wood
word wore work world worry worse worst would write written wrong wrote
yard yeah year yellow yesterday young your yours yourself
`;

const COMMON = new Set(WORDS.split(/\s+/));

/** Expects lower case, straight apostrophes and no possessive. */
export function isCommon(word: string): boolean {
  if (word.length < 4 || word.includes("'") || COMMON.has(word)) return true;
  const stem = word.replace(/i(?:es|ed)$/, "y").replace(/(?:ing|ed|er|es|ly|s|d|y)$/, "");
  const single = stem.replace(/(.)\1$/, "$1");
  // "dogs" and "running" belong with "dog" and "run".
  if (/(?:ing|ed|s)$/.test(word) && single.length === 3 && /[aeiouy]/.test(single)) return true;
  return COMMON.has(stem) || COMMON.has(`${stem}e`) || COMMON.has(`${stem}y`) || COMMON.has(single);
}
