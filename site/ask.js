// The approval card: same question and same two answers as in the app.
const card = document.getElementById('ask')
const out = card.querySelector('output')
const question = out.innerHTML
const answers = {
  ran: '<p class="ran"><strong>You allowed it.</strong></p><code>DELETE 1284</code>',
  denied: '<p class="denied"><strong>You denied it.</strong></p><p>Nothing ran. Claude gets your answer and carries on without this command.</p>',
}
card.addEventListener('click', (e) => {
  const button = e.target.closest('[data-answer]')
  if (!button) return
  const answer = button.dataset.answer
  card.dataset.state = answer
  out.innerHTML = answer === 'waiting' ? question : `${answers[answer]}<button class="btn quiet" type="button" data-answer="waiting" style="margin-top:.8rem">Ask again</button>`
  out.querySelector('button').focus()
})
