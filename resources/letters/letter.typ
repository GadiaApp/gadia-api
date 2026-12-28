#let data = json("letters.json")

#set document(title: data.title, author: data.author)
#set page(paper: "a4", margin: (x: 25mm, top: 20mm, bottom: 20mm))
#set text(lang: "fr", region: "FR", font: "Libertinus Serif", size: 11pt)
#set par(leading: 0.65em, spacing: 1.1em)

#let lines(rows) = rows.map(row => [#row]).join(linebreak())

#for (index, letter) in data.letters.enumerate() {
  if index > 0 { pagebreak() }

  block(height: 28mm, width: 85mm, {
    if data.logo != none {
      image(data.logo, height: 12mm, alt: "Logo de l’établissement")
      v(-2mm)
    }
    strong(letter.school)
    if letter.letterhead.len() > 0 {
      linebreak()
      text(size: 9pt, lines(letter.letterhead))
    }
  })

  block(height: 32mm, width: 100%, inset: (left: 80mm), {
    strong(lines(letter.recipients.map(one => one.name)))
    if letter.address.len() > 0 {
      linebreak()
      lines(letter.address)
    }
  })

  block(inset: (left: 80mm), letter.date)
  v(6mm)
  heading(level: 1, text(size: 11pt, letter.subject))
  v(3mm)

  for one in letter.blocks {
    if "items" in one {
      list(..one.items.map(item => [#item]))
    } else {
      par(lines(one.text.split("\n")))
    }
  }
}
