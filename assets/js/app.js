// Golden Saucer: a high-low card game with a survival twist.
// Same rules as the 2020 original: a 26-card deck (1 to 13, each twice) that only refills when it runs out,
// win = double your bet, a tie loses, every bet costs both of you 1 health (2 when you lose),
// food restores health, the High Rollers Lounge opens at 10,000, and 100,000 credits wins.
(() => {
  const GOAL = 100000
  const VIP_AT = 10000
  const HP_MAX = 10
  const FOOD = {
    main: [
      { key: 'takoyaki', name: 'Takoyaki', cost: 250, hp: 2 },
      { key: 'cheeseburger', name: 'Cheeseburger', cost: 500, hp: 5 },
      { key: 'tempura', name: 'Tempura', cost: 750, hp: 8 }
    ],
    vip: [
      { key: 'escargot', name: 'Escargot', cost: 2000, hp: 2 },
      { key: 'steak', name: 'Steak', cost: 4000, hp: 5 },
      { key: 'sushi', name: 'Sushi plate', cost: 6000, hp: 8 }
    ]
  }
  const ALBUM = ['takoyaki', 'cheeseburger', 'tempura', 'highroller', 'escargot', 'steak', 'sushi', 'winner']
  const NAMES = { takoyaki: 'Takoyaki', cheeseburger: 'Cheeseburger', tempura: 'Tempura', escargot: 'Escargot', steak: 'Steak', sushi: 'Sushi plate', highroller: 'High Roller', winner: 'Going home' }

  const $ = (id) => document.getElementById(id)
  const fmt = (n) => n.toLocaleString('en-US')
  const pick = (a) => a[Math.floor(Math.random() * a.length)]

  const store = {
    get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } },
    set: (k, v) => localStorage.setItem(k, JSON.stringify(v))
  }
  const stats = store.get('gs-stats', { played: 0, wins: 0, best: 500 })
  const album = new Set(store.get('gs-album', []))
  let oddsOn = store.get('gs-odds', false)
  let soundOn = store.get('gs-sound', true)

  let deck, dealer, credits, minBet, maxBet, vip, hpYou, hpFriend, busy, playing
  let run // this game's story, for the victory screen

  // ---------- sound ----------
  let ctx
  function tone(freq, dur = 0.1, type = 'triangle', vol = 0.06, when = 0) {
    if (!soundOn) return
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)()
      const t = ctx.currentTime + when
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.type = type
      o.frequency.value = freq
      g.gain.setValueAtTime(vol, t)
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      o.connect(g).connect(ctx.destination)
      o.start(t)
      o.stop(t + dur + 0.02)
    } catch (e) { /* no audio */ }
  }
  const sfx = {
    card: () => tone(900, 0.04, 'square', 0.03),
    win: () => [660, 880, 1320].forEach((f, i) => tone(f, 0.14, 'triangle', 0.06, i * 0.08)),
    lose: () => { tone(300, 0.2, 'sawtooth', 0.04); tone(200, 0.3, 'sawtooth', 0.04, 0.12) },
    coin: () => { tone(1200, 0.06, 'square', 0.03); tone(1600, 0.08, 'square', 0.03, 0.05) },
    fanfare: () => [523, 659, 784, 1046, 784, 1046].forEach((f, i) => tone(f, 0.2, 'triangle', 0.07, i * 0.13))
  }
  const buzz = (p) => { if (navigator.vibrate) navigator.vibrate(p) }

  // ---------- deck ----------
  const fresh = () => Array.from({ length: 26 }, (_, i) => (i >> 1) + 1)
  const draw = () => deck.splice(Math.floor(Math.random() * deck.length), 1)[0]
  function dealDealer() {
    dealer = draw()
    if (deck.length === 0) { // nothing left for you to draw: reshuffle and deal again
      deck = fresh()
      toast('Deck reshuffled')
      dealer = draw()
    }
  }

  // ---------- ui bits ----------
  function toast(t) {
    const el = $('toast')
    el.textContent = t
    el.classList.add('on')
    clearTimeout(toast.t)
    toast.t = setTimeout(() => el.classList.remove('on'), 1600)
  }
  function say(t) {
    const p = $('say')
    p.textContent = t
    p.classList.remove('pop')
    void p.offsetWidth
    p.classList.add('pop')
  }
  function bump(el, cls) {
    el.classList.remove(cls)
    void el.offsetWidth
    el.classList.add(cls)
  }

  const step = () => (vip ? 500 : 50)
  const betMin = () => Math.min(minBet, credits)
  const betMax = () => Math.min(maxBet, credits)

  function renderBet(keep) {
    const s = $('betSlider')
    const lo = betMin()
    const hi = betMax()
    s.min = lo
    s.max = hi
    s.step = lo === hi ? 1 : step()
    const v = Math.max(lo, Math.min(hi, keep ?? Number(s.value)))
    s.value = v
    $('betAmt').textContent = fmt(Number(s.value))
    $('betRange').textContent = credits < minBet ? 'all you have left' : `${fmt(lo)} to ${fmt(hi)}`
  }

  function renderHp() {
    for (const [id, hp] of [['hpYou', hpYou], ['hpFriend', hpFriend]]) {
      const box = $(id)
      box.querySelector('.hp-num').textContent = Math.max(0, hp)
      box.querySelector('.bar').innerHTML = Array.from({ length: HP_MAX }, (_, i) => `<i class="${i < hp ? 'on' : ''}"></i>`).join('')
      box.classList.toggle('low', hp < 3)
      box.querySelector('.face').textContent = hp < 3 ? '😵' : hp < 6 ? (id === 'hpYou' ? '😐' : '😟') : (id === 'hpYou' ? '🙂' : '😊')
    }
  }

  function renderCredits(dir) {
    const el = $('credits')
    el.textContent = fmt(credits)
    if (dir) bump(el, dir)
    const pct = Math.min(100, (credits / GOAL) * 100)
    $('goalBar').style.width = `${pct}%`
    $('goalPct').textContent = `${pct < 10 ? pct.toFixed(1) : Math.floor(pct)}%`
    const lounge = $('lounge')
    lounge.hidden = vip || !playing
    const open = credits >= VIP_AT
    lounge.disabled = !open
    lounge.classList.toggle('locked', !open)
    lounge.textContent = open ? '✦ Enter the High Rollers Lounge' : `🔒 High Rollers Lounge opens at ${fmt(VIP_AT)} credits`
  }

  function renderOdds() {
    $('odds').hidden = !oddsOn
    if (!oddsOn) return
    const n = deck.length
    const hi = deck.filter((c) => c > dealer).length
    const lo = deck.filter((c) => c < dealer).length
    const tie = n - hi - lo
    $('oddHigh').textContent = `${((hi / n) * 100).toFixed(1)}%`
    $('oddLow').textContent = `${((lo / n) * 100).toFixed(1)}%`
    $('oddTie').textContent = `${((tie / n) * 100).toFixed(1)}%`
  }

  function renderDeck() {
    const counts = Array(14).fill(0)
    deck.forEach((c) => counts[c]++)
    $('deck').innerHTML = counts.slice(1).map((c, i) => `<span class="c${c}" title="${i + 1}: ${c} left">${i + 1}<i></i></span>`).join('')
  }

  function renderFood() {
    const list = vip ? FOOD.vip : FOOD.main
    $('food').innerHTML = list.map((f) => `
      <button class="food${f.cost >= credits ? ' cant' : ''}" data-food="${f.key}">
        <img src="assets/art/${f.key}.webp" alt="" loading="lazy">
        <b>${f.name}</b>
        <small><span class="price">${fmt(f.cost)}</span> · +${f.hp} HP</small>
      </button>`).join('')
    $('food').querySelectorAll('.food').forEach((b) => b.addEventListener('click', () => openFood(list.find((f) => f.key === b.dataset.food))))
  }

  function renderDealer(animate) {
    const c = $('dealerCard')
    c.querySelector('.n').textContent = dealer
    if (animate) { bump(c, 'deal'); sfx.card() }
  }

  function renderAll() {
    $('where').textContent = vip ? '✦ High Rollers Lounge ✦' : 'Main Lounge'
    $('foodTitle').textContent = vip ? 'Fine dining' : 'Snack bar'
    $('foodSub').textContent = vip ? 'Everything costs more up here' : 'Every bet makes you both hungrier'
    $('dealerLabel').textContent = vip ? 'VIP dealer' : 'Dealer'
    document.body.classList.toggle('vip', vip)
    renderCredits()
    renderHp()
    renderBet()
    renderOdds()
    renderDeck()
    renderFood()
  }

  function setBusy(b) {
    busy = b
    $('betHigh').disabled = b
    $('betLow').disabled = b
  }

  // ---------- flow ----------
  function newGame() {
    deck = fresh()
    credits = 500
    minBet = 250
    maxBet = 2500
    vip = false
    hpYou = 6
    hpFriend = 5
    playing = true
    afterRound.told = false
    run = { rounds: 0, wins: 0, streak: 0, bestStreak: 0, peak: 500, meals: 0, fresh: new Set() }
    $('victory').hidden = true
    stats.played++
    store.set('gs-stats', stats)
    closeSheet()
    $('title').hidden = true
    $('game').hidden = false
    $('playerCard').classList.remove('open')
    $('result').className = 'result'
    dealDealer()
    renderAll()
    renderBet(minBet)
    renderDealer(true)
    setBusy(false)
    say(pick([
      "Okay. 500 credits. Higher or lower than the dealer's card? I believe in you!",
      "Let's do this. Watch the deck: once a card is out, it's out until the reshuffle."
    ]))
    window.scrollTo({ top: 0 })
  }

  function bet(dir) {
    if (busy || !playing) return
    const amount = Number($('betSlider').value)
    if (amount > credits || amount < betMin()) return say("We don't have enough credits for that!")
    setBusy(true)
    const mine = draw()
    const win = dir === 'high' ? mine > dealer : mine < dealer
    const card = $('playerCard')
    card.querySelector('.front .n').textContent = mine
    card.classList.add('open')
    sfx.card()

    setTimeout(() => {
      credits += win ? amount : -amount
      run.rounds++
      if (win) { run.wins++; run.streak++; run.bestStreak = Math.max(run.bestStreak, run.streak) } else run.streak = 0
      run.peak = Math.max(run.peak, credits)
      const loss = win ? 1 : 2
      hpYou -= loss
      hpFriend -= loss
      const r = $('result')
      r.textContent = win ? `+${fmt(amount)}  ·  -1 HP each` : mine === dealer ? `Tie! House wins  ·  -2 HP each` : `-${fmt(amount)}  ·  -2 HP each`
      r.className = `result on ${win ? 'win' : 'lose'}`
      if (win) { sfx.win(); buzz(25) } else { sfx.lose(); buzz([50, 40, 50]); bump($('hpYou'), 'hit'); bump($('hpFriend'), 'hit') }
      renderCredits(win ? 'up' : 'down')
      renderHp()
      if (credits > stats.best) { stats.best = credits; store.set('gs-stats', stats) }
      if (win) say(pick(["YES! Our number's " + mine + '. Keep it going!', 'We won! My stomach is rumbling though...', 'Nice call! ' + mine + ' it is.']))
      else say(mine === dealer ? `A ${mine}, same as the dealer. Ties go to the house. Ugh.` : pick([`A ${mine}... we lost that one.`, "Ouch. Deep breaths. We've got this.", `${mine}. Not our round.`]))
    }, 520)

    setTimeout(() => {
      $('result').className = 'result'
      card.classList.remove('open')
      if (afterRound()) return
      if (deck.length === 0) { deck = fresh(); toast('Deck reshuffled') }
      dealDealer()
      renderDealer(true)
      renderOdds()
      renderDeck()
      renderFood()
      renderBet()
      setBusy(false)
    }, 1900)
  }

  // returns true when the game ended
  function afterRound() {
    if (credits >= GOAL) return end('win')
    if (credits <= 0) return end('broke')
    if (hpYou < 1) return end('you')
    if (hpFriend < 1) return end('friend')
    if (!vip && credits >= VIP_AT && !afterRound.told) {
      afterRound.told = true
      say("Wow! We have enough for the High Rollers Lounge! Bigger bets, pricier food, and no going back.")
      unlocked()
    } else if (hpYou < 3 && hpFriend < 3) say("We're both running on empty. Snack bar, please!")
    else if (hpYou < 3) say('Your health is low. Grab something from the snack bar before you faint!')
    else if (hpFriend < 3) say("I'm starving... could you buy me something?")
    return false
  }

  function end(why) {
    playing = false
    setBusy(true)
    const won = why === 'win'
    if (won) {
      stats.wins++
      store.set('gs-stats', stats)
      addAlbum('winner')
      return setTimeout(victory, 600)
    }
    const body = {
      win: `<div class="hero"><img src="assets/art/winner.webp" alt=""><h2 id="sheetTitle">You did it!</h2>
        <p>${fmt(credits)} credits. Enough for two tickets on the first flight home. On the way to the airport you stop at a takoyaki stall, and you both eat in happy silence as the island lights fade behind you.</p></div>`,
      broke: `<div class="hero"><div class="big">💸</div><h2 id="sheetTitle">Out of credits</h2>
        <p>"We're going to be stuck here forever... but wait, I found another 500 credits lying around. One more try?"</p></div>`,
      you: `<div class="hero"><div class="big">😵</div><h2 id="sheetTitle">You fainted</h2>
        <p>You forgot to eat and passed out at the table. Watch your health next time: every bet makes you hungrier.</p></div>`,
      friend: `<div class="hero"><div class="big">🥺</div><h2 id="sheetTitle">Your friend fainted</h2>
        <p>Your best friend ran out of energy. Don't forget to feed them next time!</p></div>`
    }[why]
    setTimeout(() => openSheet(`${body}
      <button class="btn gold" id="againBtn">${won ? 'Play again' : 'Try again'}</button>
      <button class="btn ghost" id="titleBtn">Back to title</button>`, false), 700)
  }

  // ---------- winning: a full-screen celebration ----------
  function stickerArt(k) {
    if (k === 'highroller') return '<span class="vs-star">✦</span>'
    return `<img src="assets/art/${k}.webp" alt="">`
  }

  function victory() {
    const v = $('victory')
    const have = ALBUM.filter((k) => album.has(k)).length
    const pct = Math.round((have / ALBUM.length) * 100)
    $('vTrips').textContent = stats.wins === 1 ? 'First trip home!' : `Trip home #${stats.wins}`
    $('vRounds').textContent = run.rounds
    $('vRate').textContent = `${run.rounds ? Math.round((run.wins / run.rounds) * 100) : 0}%`
    $('vStreak').textContent = run.bestStreak
    $('vMeals').textContent = run.meals
    $('vHave').textContent = `${have} of ${ALBUM.length} stickers`
    $('vRing').style.setProperty('--p', 0)
    $('vPct').textContent = '0%'
    $('vMissing').textContent = have === ALBUM.length
      ? 'Album complete. You saw everything Golden Saucer has.'
      : `Still to find: ${ALBUM.filter((k) => !album.has(k)).map((k) => NAMES[k]).join(', ')}`
    $('vStickers').innerHTML = ALBUM.map((k, i) => album.has(k)
      ? `<div class="vs ${run.fresh.has(k) ? 'new' : ''}" style="--d:${0.9 + i * 0.12}s">${stickerArt(k)}${run.fresh.has(k) ? '<b>NEW</b>' : ''}<span>${NAMES[k]}</span></div>`
      : `<div class="vs locked" style="--d:${0.9 + i * 0.12}s"><i>?</i><span>???</span></div>`).join('')
    v.hidden = false
    v.scrollTop = 0
    v.classList.remove('go')
    void v.offsetWidth
    v.classList.add('go')
    sfx.fanfare()
    buzz([40, 60, 40, 60, 120])
    confetti()
    // count the credits up, then fill the album ring
    const start = performance.now()
    const dur = 1600
    const tickUp = (now) => {
      const t = Math.min(1, (now - start) / dur)
      const e = 1 - Math.pow(1 - t, 3)
      $('vCredits').textContent = fmt(Math.round(credits * e))
      if (t < 1) requestAnimationFrame(tickUp)
    }
    requestAnimationFrame(tickUp)
    setTimeout(() => {
      $('vRing').style.setProperty('--p', pct)
      let n = 0
      const step = () => { n = Math.min(pct, n + 2); $('vPct').textContent = `${n}%`; if (n < pct) setTimeout(step, 18) }
      step()
    }, 1500)
    setTimeout(() => $('vAgain').focus({ preventScroll: true }), 300)
  }

  function confetti() {
    const cv = $('confetti')
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    cv.width = innerWidth * dpr
    cv.height = innerHeight * dpr
    const c = cv.getContext('2d')
    c.scale(dpr, dpr)
    const cols = ['#f6c453', '#ffe7a3', '#35d39a', '#ff5d73', '#b38cff', '#5ee0d0', '#ffffff']
    const bits = Array.from({ length: 160 }, (_, i) => ({
      x: innerWidth / 2 + (Math.random() - 0.5) * 60,
      y: innerHeight * 0.32,
      vx: (Math.random() - 0.5) * 14,
      vy: -6 - Math.random() * 12,
      w: 5 + Math.random() * 6,
      h: 3 + Math.random() * 5,
      r: Math.random() * 6,
      vr: (Math.random() - 0.5) * 0.4,
      col: cols[i % cols.length],
      delay: i < 80 ? 0 : 40 + Math.random() * 60
    }))
    let frame = 0
    const loop = () => {
      frame++
      c.clearRect(0, 0, innerWidth, innerHeight)
      let alive = 0
      for (const b of bits) {
        if (frame < b.delay) { alive++; continue }
        b.vy += 0.32
        b.vx *= 0.99
        b.x += b.vx
        b.y += b.vy
        b.r += b.vr
        if (b.y < innerHeight + 20) alive++
        c.save()
        c.translate(b.x, b.y)
        c.rotate(b.r)
        c.fillStyle = b.col
        c.fillRect(-b.w / 2, -b.h / 2, b.w, b.h * Math.abs(Math.cos(frame / 8 + b.r)))
        c.restore()
      }
      if (alive && frame < 400 && !$('victory').hidden) requestAnimationFrame(loop)
      else c.clearRect(0, 0, innerWidth, innerHeight)
    }
    requestAnimationFrame(loop)
  }

  // the moment you reach 10,000: a short celebration, then the button keeps shining
  function unlocked() {
    const el = $('unlock')
    el.hidden = false
    el.classList.remove('go')
    void el.offsetWidth
    el.classList.add('go')
    sfx.fanfare()
    buzz([30, 40, 30, 40, 80])
    clearTimeout(unlocked.t)
    unlocked.t = setTimeout(() => { el.hidden = true }, 4200)
  }

  function enterLounge() {
    openSheet(`<div class="hero"><div class="big">✦</div><h2 id="sheetTitle">High Rollers Lounge</h2>
      <p>Bets from 2,500 to 25,000. The food costs more in here, and once you go in there's no going back.</p></div>
      <button class="btn gold" id="goVip">Let's go in</button>
      <button class="btn ghost" data-close>Not yet</button>`)
    $('goVip').addEventListener('click', () => {
      closeSheet()
      setBusy(true)
      // the gold doors close on the main lounge and open on the new room
      const doors = $('doors')
      doors.hidden = false
      doors.className = 'doors closing'
      sfx.card()
      setTimeout(() => {
        vip = true
        minBet = 2500
        maxBet = 25000
        deck = fresh()
        dealDealer()
        renderAll()
        renderBet(minBet)
        window.scrollTo({ top: 0 })
        sfx.fanfare()
        buzz([30, 50, 30])
      }, 700)
      setTimeout(() => { doors.className = 'doors opening' }, 1700)
      setTimeout(() => {
        doors.hidden = true
        doors.className = 'doors'
        renderDealer(true)
        setBusy(false)
        addAlbum('highroller')
        say("Everything here is so shiny I can't see. This is it, old friend. Good luck!")
      }, 2600)
    })
  }

  function openFood(f) {
    if (f.cost >= credits) return say("We can't afford that right now. Maybe win a little first?")
    openSheet(`<div class="hero"><img src="assets/art/${f.key}.webp" alt=""><h2 id="sheetTitle">${f.name}</h2>
      <p>${fmt(f.cost)} credits · +${f.hp} health</p></div>
      <div class="who-pick">
        <button class="btn gold" data-for="you">For you<small>${Math.max(0, hpYou)} → ${Math.min(HP_MAX, hpYou + f.hp)} HP</small></button>
        <button class="btn gold" data-for="friend">For your friend<small>${Math.max(0, hpFriend)} → ${Math.min(HP_MAX, hpFriend + f.hp)} HP</small></button>
      </div>`)
    $('sheetBody').querySelectorAll('[data-for]').forEach((b) => b.addEventListener('click', () => {
      credits -= f.cost
      if (b.dataset.for === 'you') hpYou = Math.min(HP_MAX, hpYou + f.hp)
      else hpFriend = Math.min(HP_MAX, hpFriend + f.hp)
      addAlbum(f.key)
      run.meals++
      sfx.coin()
      closeSheet()
      renderCredits('down')
      renderHp()
      renderFood()
      renderBet()
      say(b.dataset.for === 'you' ? `Good idea. Enjoy the ${f.name.toLowerCase()}!` : `Mmm, ${f.name.toLowerCase()}! Thank you, best friend!`)
    }))
  }

  function addAlbum(k) {
    if (album.has(k)) return
    if (run) run.fresh.add(k)
    album.add(k)
    store.set('gs-album', [...album])
    setTimeout(() => toast(`New sticker: ${NAMES[k]}`), 300)
  }

  function openMenu() {
    openSheet(`<h2 id="sheetTitle">Menu</h2>
      <div class="menu-list">
        <button class="btn ghost" data-open="rules">📖  How to play</button>
        <button class="btn ghost" id="mOdds">🎯  Odds helper: ${oddsOn ? 'on' : 'off'}</button>
        <button class="btn ghost" id="mAlbum">🍱  Sticker album (${album.size}/${ALBUM.length})</button>
        <button class="btn ghost" id="mRestart">↻  Restart</button>
        <button class="btn ghost" id="mQuit">⌂  Back to title</button>
      </div>`)
    $('mOdds').addEventListener('click', () => { setOdds(!oddsOn); openMenu() })
    $('mAlbum').addEventListener('click', openAlbum)
    $('mRestart').addEventListener('click', newGame)
    $('mQuit').addEventListener('click', toTitle)
  }

  function openAlbum() {
    openSheet(`<h2 id="sheetTitle">Sticker album</h2>
      <p style="margin-top:-4px;color:var(--muted)">Buy each dish, reach the High Rollers Lounge and get home to fill it.</p>
      <div class="album">${ALBUM.map((k) => album.has(k)
        ? `<div>${k === 'highroller' ? '<span class="lock trophy">✦</span>' : `<img src="assets/art/${k}.webp" alt="">`}${NAMES[k]}</div>`
        : '<div><span class="lock">?</span>???</div>').join('')}</div>
      <button class="btn gold" data-close>Close</button>`)
  }

  function setOdds(on) {
    oddsOn = on
    store.set('gs-odds', on)
    $('oddsToggle').checked = on
    if (deck) renderOdds()
  }

  function toTitle() {
    playing = false
    closeSheet()
    $('game').hidden = true
    $('title').hidden = false
    document.body.classList.remove('vip')
    renderTitle()
  }

  function renderTitle() {
    $('titleStats').textContent = stats.played ? `Best: ${fmt(stats.best)} credits · Trips home: ${stats.wins}` : ''
  }

  // ---------- sheets ----------
  let lastFocus
  function openSheet(html, closable = true) {
    lastFocus = document.activeElement
    $('sheetBody').innerHTML = html
    $('sheet').hidden = false
    $('sheet').dataset.closable = closable
    $('sheet').querySelector('.close').hidden = !closable
    const again = $('againBtn')
    if (again) again.addEventListener('click', newGame)
    const t = $('titleBtn')
    if (t) t.addEventListener('click', toTitle)
    const first = $('sheetBody').querySelector('button')
    if (first) first.focus()
  }
  function closeSheet() {
    $('sheet').hidden = true
    if (lastFocus && lastFocus.focus) lastFocus.focus()
  }

  // ---------- wiring ----------
  document.addEventListener('click', (e) => {
    const open = e.target.closest('[data-open]')
    if (open) {
      if (open.dataset.open === 'menu') openMenu()
      else if (open.dataset.open === 'rules') openSheet($('tpl-rules').innerHTML)
      return
    }
    if (e.target.closest('[data-close]')) closeSheet()
    if (e.target === $('sheet') && $('sheet').dataset.closable === 'true') closeSheet()
  })
  $('startBtn').addEventListener('click', newGame)
  $('betHigh').addEventListener('click', () => bet('high'))
  $('betLow').addEventListener('click', () => bet('low'))
  $('lounge').addEventListener('click', enterLounge)
  $('vAgain').addEventListener('click', newGame)
  $('vTitle').addEventListener('click', () => { $('victory').hidden = true; toTitle() })
  $('unlockGo').addEventListener('click', () => { $('unlock').hidden = true; enterLounge() })
  $('unlock').addEventListener('click', (e) => { if (e.target.id !== 'unlockGo') $('unlock').hidden = true })
  $('betSlider').addEventListener('input', () => { $('betAmt').textContent = fmt(Number($('betSlider').value)) })
  document.querySelectorAll('[data-chip]').forEach((b) => b.addEventListener('click', () => {
    const c = b.dataset.chip
    const lo = betMin()
    const hi = betMax()
    const v = c === 'min' ? lo : c === 'max' ? hi : Math.max(lo, Math.min(hi, Math.round((lo + hi) / 2 / step()) * step()))
    renderBet(v)
    sfx.coin()
  }))
  $('oddsToggle').addEventListener('change', (e) => setOdds(e.target.checked))
  const soundBtn = $('sound')
  const renderSound = () => {
    soundBtn.textContent = soundOn ? '🔊' : '🔇'
    soundBtn.setAttribute('aria-pressed', String(soundOn))
    soundBtn.setAttribute('aria-label', soundOn ? 'Sound on' : 'Sound off')
  }
  soundBtn.addEventListener('click', () => { soundOn = !soundOn; store.set('gs-sound', soundOn); renderSound() })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('sheet').hidden && $('sheet').dataset.closable === 'true') return closeSheet()
    if ($('game').hidden || !$('sheet').hidden) return
    if (e.key === 'ArrowUp' || e.key.toLowerCase() === 'h') { e.preventDefault(); bet('high') }
    if (e.key === 'ArrowDown' || e.key.toLowerCase() === 'l') { e.preventDefault(); bet('low') }
  })

  setOdds(oddsOn)
  renderSound()
  renderTitle()
})()
