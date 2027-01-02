/**
 * One form on each page. Each zone that the reader needs says where it is, under the label "zone".
 * The reader only knows these zones: the rest of the page can change freely. The zones themselves can
 * never move: people still have the sheets of before, and a lost one is printed again.
 */
#let data = json("sheets.json")
#let left-edge = 22mm
#let text-width = 166mm
#let box-size = 5mm
#let marker-size = 6mm
#let row-height = 12mm
#let first-row = 84mm

#set document(title: data.title, author: if data.school == "" { "Gadia" } else { data.school })
#set page(paper: "a4", margin: 0mm)
#show heading: set block(above: 0mm, below: 0mm)
#show heading: set text(size: 1em)
#set text(lang: "fr", region: "FR", font: "Libertinus Serif", size: 12pt, hyphenate: false)

#let at(x, y, body) = place(top + left, dx: x, dy: y, body)

/** Draws a zone, and says its place in millimetres. */
#let zone(sheet, kind, name, x, y, width, height, body) = at(x, y, {
  context [#metadata((
    sheet: sheet,
    kind: kind,
    name: name,
    x: here().position().x / 1mm,
    y: here().position().y / 1mm,
    width: width / 1mm,
    height: height / 1mm,
  )) <zone>]
  block(width: width, height: height, body)
})

/**
 * A text that gets smaller until it fits: a long name never covers what is under it. Its height
 * counts the accents of the capitals, which would be cut otherwise.
 */
#let fitted(x, y, width, height, size, body, place-in: top, least: 6pt) = at(x, y, {
  set text(top-edge: "ascender", bottom-edge: "descender")
  set par(leading: 0.15em)
  context {
    let chosen = size
    while chosen > least and measure(block(width: width, text(size: chosen, body))).height > height {
      chosen -= 0.5pt
    }
    block(width: width, height: height, clip: true, align(place-in, text(size: chosen, body)))
  }
})

#let solid = rect(width: 100%, height: 100%, fill: black)
#let hollow = rect(width: 100%, height: 100%, inset: 1.5mm, fill: black, rect(width: 100%, height: 100%, fill: white))
#let frame = rect(width: 100%, height: 100%, stroke: 0.3mm)

#let markers(sheet) = {
  let (near, right, bottom) = (10mm, 210mm - 10mm - marker-size, 297mm - 10mm - marker-size)
  let marker(name, x, y, body) = zone(sheet, "marker", name, x, y, marker-size, marker-size, body)
  marker("top-left", near, near, solid)
  marker("top-right", right, near, solid)
  marker("bottom-left", near, bottom, solid)
  marker("bottom-right", right, bottom, hollow)
}

#let codes(sheet, one) = {
  let side = one.code.modules * 0.75mm
  let drawing = image(bytes(one.code.svg), width: side, alt: "Numéro " + one.short)
  zone(sheet, "code", "top", 169mm, 21mm, side, side, drawing)
  zone(sheet, "code", "bottom", 169mm, 259mm, side, side, drawing)
}

/** The school is what people see first. Without a logo of its own, the one of Gadia is there. */
#let header = {
  let width = if data.logo == none { 36mm } else { 20mm }
  let file = if data.logo == none { "gadia.svg" } else { data.logo }
  let says = if data.logo == none { "Gadia" } else { "Logo de l’établissement" }
  at(left-edge, 19mm, image(file, width: width, height: 20mm, fit: "contain", alt: says))
  let x = left-edge + width + 4mm
  fitted(x, 19mm, 165mm - x, 9mm, 17pt, strong(data.school))
  fitted(x, 28.5mm, 165mm - x, 12mm, 9.5pt, data.letterhead.join(linebreak()))
  at(left-edge, 43mm, line(length: text-width, stroke: 0.4mm))
}

#let request(one) = {
  let (title, person, question, rule) = if one.isLarge { (20pt, 20pt, 15pt, 20pt) } else { (18pt, 15pt, 11.5pt, 15pt) }
  fitted(left-edge, 44.5mm, 165mm, 8.5mm, title, heading(level: 1, data.title))
  if one.recipient == none {
    fitted(left-edge, 54mm, 165mm, 6.5mm, person, strong[Questionnaire anonyme])
    fitted(left-edge, 60.5mm, 165mm, 5mm, 9.5pt)[N’écrivez ni nom, ni classe. Le numéro sert seulement à refuser les copies.]
  } else {
    fitted(left-edge, 54mm, 165mm, 8.5mm, person)[*#one.recipient.name* #h(3mm) #one.recipient.className]
  }
  fitted(left-edge, 66mm, 165mm, 7mm, question, data.question)
  fitted(left-edge, 73mm, 165mm, 8.5mm, rule, strong(data.instruction))
}

#let is-series(option) = option.at("isSeries", default: false)
#let electives-of(one) = one.options.filter(option => not is-series(option))
#let series-of(one) = one.options.filter(is-series)

/** One column for large letters or a few answers, two for the others. */
#let is-single(one, list) = one.isLarge or list.len() <= 4
#let count-rows(one, single, list) = if single { list.len() } else { calc.ceil(list.len() / 2) }

/** The series come last, under a line that is their heading. */
#let rows-of(one) = {
  let (electives, series) = (electives-of(one), series-of(one))
  let first = count-rows(one, is-single(one, electives), electives)
  if series.len() == 0 { first } else { first + 1 + count-rows(one, one.isLarge, series) }
}

#let boxes(sheet, one, list, single, top) = {
  let rows = count-rows(one, single, list)
  for (index, option) in list.enumerate() {
    let is-second = index >= rows
    let x = if is-second { 112mm } else { left-edge }
    let y = top + calc.rem(index, rows) * row-height
    let width = if single { 156mm } else if is-second { 75mm } else { 80mm }
    zone(sheet, "option", option.id, x, y, box-size, box-size, frame)
    fitted(x + 8mm, y - 3mm, width, 11mm, if one.isLarge { 18pt } else { 12pt }, option.label, place-in: horizon)
  }
}

#let options(sheet, one) = {
  let (electives, series) = (electives-of(one), series-of(one))
  let single = is-single(one, electives)
  boxes(sheet, one, electives, single, first-row)
  if series.len() > 0 {
    let top = first-row + count-rows(one, single, electives) * row-height
    let size = if one.isLarge { 15pt } else { 12pt }
    at(left-edge, top - 2mm, line(length: text-width, stroke: 0.2mm))
    fitted(left-edge, top, text-width, 7mm, size)[*Ou une voie technologique* : une seule case, sans spécialité.]
    boxes(sheet, one, series, one.isLarge, top + row-height)
  }
}

#let advice(one, y) = {
  let size = if one.isLarge { 13pt } else { 11pt }
  fitted(left-edge, y, text-width, 7mm, size, {
    [Comme ceci : ]
    box(width: box-size, height: box-size, fill: black, baseline: 1mm)
    [#h(4mm) Une erreur ? *Effacez bien* la case, puis noircissez-en une autre.]
  })
  if not one.isLarge {
    fitted(left-edge, y + 8.5mm, text-width, 5mm, 10.5pt)[Stylo noir ou bleu foncé. Ne pliez pas la feuille. Laissez sécher le correcteur blanc.]
  }
  if data.giveBack != none {
    fitted(left-edge, y + if one.isLarge { 8mm } else { 14mm }, text-width, 7mm, size, strong(data.giveBack))
  }
}

/** What to do with the pile once it is back. This page is not for the copier. */
#let guide = pad(x: left-edge, y: 22mm, {
  heading(level: 1, text(size: 20pt)[Quand les feuilles reviennent])
  v(4mm)
  [*#data.title*, #data.sheets.len() feuilles. Gardez cette page près du copieur, sans la scanner.]
  v(2mm)
  set enum(spacing: 5mm)
  enum(
    [Enlevez les agrafes et les trombones. Dépliez les coins.],
    [Posez tout le paquet dans le chargeur. L’ordre et le sens des feuilles ne comptent pas.],
    [Choisissez *200 ou 300 points par pouce*, en noir et blanc ou en gris.],
    [Choisissez le format *PDF* et la taille réelle.],
    [Déposez le fichier dans Gadia. S’il dépasse 100 Mo, faites-en plusieurs.],
  )
})

#if data.hasGuide {
  guide
  pagebreak()
}
#for (index, one) in data.sheets.enumerate() {
  if index > 0 { pagebreak() }
  markers(index)
  header
  request(one)
  codes(index, one)
  let last = first-row + (rows-of(one) - 1) * row-height
  options(index, one)
  let y = calc.max(152mm, last + if one.isLarge { 14mm } else { 20mm })
  advice(one, y)
  if data.isSigned and one.recipient != none {
    let top = y + if one.isLarge { 24mm } else { 39mm }
    at(left-edge, top - 6.5mm, strong[Signature d’un responsable])
    zone(index, "signature", "signature", left-edge, top, 90mm, 24mm, frame)
  }
  at(left-edge, 269mm)[Page 1/1 #h(5mm) #text(font: "DejaVu Sans Mono", size: 14pt, weight: "bold", one.short)]
}
