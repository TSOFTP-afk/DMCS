// Draw each item once per round, without repeating the last draw at a boundary.
export function shuffledPicker(items, random = Math.random) {
  let deck = [], last
  return () => {
    if (!deck.length) {
      deck = [...items]
      for (let i=deck.length-1; i>0; --i) {
        const j = Math.floor(random()*(i+1))
        ;[deck[i],deck[j]] = [deck[j],deck[i]]
      }
      if (deck.at(-1)===last) deck.reverse()
    }
    last = deck.pop()
    return last
  }
}
