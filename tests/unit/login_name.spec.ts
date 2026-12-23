import { test } from '@japa/runner'
import { loginBase } from '#services/login_name'

test.group('Login name', () => {
  test('{login} for {firstName} {lastName}')
    .with([
      { firstName: 'Hélène', lastName: 'Dupont', login: 'helene.dupont' },
      { firstName: 'Jean-Pierre', lastName: 'de La Tour', login: 'jean-pierre.delatour' },
      { firstName: 'Zoë', lastName: "L'Œuvre", login: 'zoe.loeuvre' },
      { firstName: 'Łukasz', lastName: 'Strauß', login: 'lukasz.strauss' },
      { firstName: 'Søren', lastName: 'Đặng', login: 'soren.dang' },
      { firstName: 'Li', lastName: '李', login: 'li' },
      { firstName: '伟', lastName: 'Wang', login: 'wang' },
      { firstName: '伟', lastName: '李', login: 'user' },
      { firstName: '-Anne-', lastName: ' - ', login: 'anne' },
      { firstName: 'Paul 2', lastName: 'Martin3', login: 'paul.martin' },
    ])
    .run(({ assert }, { login, ...person }) => {
      assert.equal(loginBase(person), login)
    })

  test('prefers the usage name', ({ assert }) => {
    const person = { firstName: 'Marie', lastName: 'Martin' }
    assert.equal(loginBase({ ...person, usageName: 'Bernard' }), 'marie.bernard')
    assert.equal(loginBase({ ...person, usageName: '' }), 'marie.martin')
    assert.equal(loginBase({ ...person, usageName: null }), 'marie.martin')
  })

  test('cuts a very long name', ({ assert }) => {
    const long = loginBase({ firstName: 'Paul', lastName: 'x'.repeat(200) })
    assert.lengthOf(long, 60)
    const cut = loginBase({ firstName: 'a'.repeat(59), lastName: 'Martin' })
    assert.equal(cut, 'a'.repeat(59))
  })
})
