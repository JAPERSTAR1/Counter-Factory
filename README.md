# Counter Factory

Two threads each add 1 to a shared counter. Why does it sometimes finish at 1 instead of 2? Follow each robot through Read, Increment and Write, then repeat the experiment with a mutex.

**[Run the simulator](https://japerstar1.github.io/Counter-Factory/)**

## Illustrated guides

- [English user guide (PDF)](./Counter%20Factory%20-%20English%20Visual%20Guide.pdf)
- [دليل الاستخدام المصوّر بالعربية (PDF)](./Counter%20Factory%20-%20Arabic%20Visual%20Guide.pdf)

## Try it

1. Set **Threads** to 2 and **Operations per thread** to 1. Leave **Initial counter** at 0 and **Increment** at 1.
2. Choose **Single core** and **Race condition**. Press **Step** six times. Select the red event to see how both workers wrote 1.
3. Choose **Blocking lock** and press **Start**. The second worker waits until the first releases the mutex. The counter reaches 2.
4. Switch to **Multi-core** to compare the tracks. Try starting at 10 with an increment of 5. The same two workers finish at 15 without the mutex and 20 with it.

To run offline, keep `index.html`, `styles.css` and `simulation.js` in the same folder and open `index.html` in a browser.

## CS3608 Operating Systems

[Assignment 2 · LLM and Prompt Engineering report (PDF)](./Assignment%202%20-%20LLM%20and%20Prompt%20Engineering.pdf)
