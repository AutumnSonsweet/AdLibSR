<div align="center">
  <img src="public/favicon.svg" width="96" alt="">
  <h1>即兴超分</h1>
  <p>其实图上本没有细节，放大得多了，也便有了细节。</p>
  <p>
    <a href="https://autumnsonsweet.github.io/AdLibSR/"><b>在线使用</b></a> |
    <a href="README.en.md">English</a>
  </p>
  <br>
  <img src="docs/zh-desktop.webp" width="720" alt="一张 384×216 的街景放大到 4 倍，左边是双三次插值，右边是即兴超分，下面是三处局部">
</div>

<br>

我们做了一种实时生成式超分算法，支持去马赛克。它比现在的生成式模型更快，细节也更多。至于这些细节原来有没有，你别管。

## 本地运行

需要 Node 24。

```sh
npm ci
npm run dev    # http://localhost:5173/
```

## 许可

代码采用 [MIT 许可证](LICENSE)。图片的来源见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
