import { submitJobOnce } from "../components/scan/submitJobOnce.ts"
import { createChecker } from "./harness.mjs"

const { check, finish } = createChecker()
const pending = { current: false }
const requests = []
const submit = (id) => submitJobOnce(pending, (selected) => new Promise((resolve, reject) => {
    requests.push({ selected, resolve, reject })
}), id)

submit(12)
submit(12)
check("two clicks before the next render submit the ticked run once",
    requests.length === 1 && requests[0].selected === 12)
await Promise.resolve()
submit(13)
check("a pending request keeps its original selection", requests.length === 1)

requests[0].reject(new Error("server refused deletion"))
await Promise.resolve()
submit(12)
check("a refused request allows retry", requests.length === 2 && requests[1]?.selected === 12)
requests[1]?.resolve()
await Promise.resolve()
submit(13)
check("a completed request allows a new selection", requests.length === 3 && requests[2]?.selected === 13)
requests[2]?.resolve()
await Promise.resolve()
finish()
