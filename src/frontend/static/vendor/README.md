# Vendored front-end files

Bootstrap is the only front-end library of this project (course rule). It is served from
this folder so the pages still work when the network blocks cdn.jsdelivr.net.

| Path | Source | Version |
|---|---|---|
| `bootstrap/bootstrap.min.css` | https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css | 5.3.3 |
| `bootstrap/bootstrap.bundle.min.js` | https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js | 5.3.3 |
| `bootstrap-icons/bootstrap-icons.min.css`, `bootstrap-icons/fonts/*` | https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/ | 1.11.3 |

Both are MIT licensed; the license headers are kept in the files.

One edit to the upstream bundle: the two error messages "Bootstrap's dropdowns/tooltips
require Popper (https://popper.js.org)" read "(popper.js.org)" here, because
`scripts/check_frontend.py` rejects any absolute URL inside a static JS file. Only the text of
an error message changed.
