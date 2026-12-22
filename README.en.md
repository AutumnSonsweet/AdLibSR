<div align="center">
  <img src="public/favicon.svg" width="96" alt="">
  <h1>AdLibSR</h1>
  <p>There was never any detail in the picture. Zoom in often enough and there will be.</p>
  <p>
    <a href="https://autumnsonsweet.github.io/AdLibSR/"><b>Try it</b></a> |
    <a href="README.md">简体中文</a>
  </p>
  <br>
  <img src="docs/en-desktop.webp" width="720" alt="A 384×216 street scene enlarged four times, bicubic interpolation on the left and AdLibSR on the right, with three parts of it below">
</div>

<br>

We made a real-time generative super-resolution algorithm that also removes mosaics. It is faster than today's generative models and adds more detail. Whether that detail was ever there is none of your business.

## Run locally

You need Node 24.

```sh
npm ci
npm run dev    # http://localhost:5173/
```

## License

The code is released under the [MIT License](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for where the pictures come from.
