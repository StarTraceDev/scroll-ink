/**
 * 初始数据脚本（幂等）。
 *
 * 运行方式：`npm run db:seed`（内部走 `prisma db seed`，由 Prisma CLI 负责加载 .env，
 * 所以脚本本身不再重复读 dotenv）。
 *
 * 幂等策略：全部走 upsert ——
 * - 用户按 email、分类/标签按 slug、文章按 slug、设置按 key；
 * - 文章标签关联先删后建（关联表没有业务含义，重跑覆盖即可）；
 * - 时间字段写固定值而非 now()，保证重复执行不产生数据漂移。
 */
import { PrismaClient, PostStatus, CommentStatus, UserRole } from '@prisma/client';
import { hash } from '@node-rs/argon2';

const prisma = new PrismaClient();

/** 演示账号口令。仅用于本地与演示环境，上线前必须在后台改掉 */
const DEMO_PASSWORD = 'ChangeMe123!';

/** 固定发布时间，避免重复 seed 时文章顺序变动 */
const PUBLISHED = {
  first: new Date('2026-11-18T09:30:00+08:00'),
  second: new Date('2026-12-08T20:10:00+08:00'),
  third: new Date('2026-12-22T11:05:00+08:00'),
};

/**
 * 中文按字符、英文按单词估算字数。
 * 为什么不用更精细的分词：这里只为 seed 出一份「看起来合理」的阅读时长，
 * 真实统计在文章模块里随渲染管线一起做。
 */
function countWords(markdown: string): number {
  const text = markdown.replace(/[#>*`-]/g, ' ');
  const cjk = text.match(/[\u4e00-\u9fa5]/g)?.length ?? 0;
  const latin = text.match(/[A-Za-z0-9]+/g)?.length ?? 0;
  return cjk + latin;
}

/** 阅读时长（分钟），按每分钟 300 字估算，最少 1 分钟 */
function readingMinutes(markdown: string): number {
  return Math.max(1, Math.round(countWords(markdown) / 300));
}

/** 演示评论的 HTML：内容固定且已转义，不引入未消毒的富文本 */
function toSafeHtml(text: string): string {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  return `<p>${escaped}</p>`;
}

const posts = [
  {
    slug: 'ink-animation-budget',
    title: '把水墨动画塞进 150KB：一次首页性能预算的推演',
    summary:
      '首页要做「树干从土里长出来、枝头开花」。在 150KB 首屏脚本预算下，我把渲染通道砍到只剩一条。',
    categorySlug: 'frontend-engineering',
    tagSlugs: ['performance', 'ink', 'nextjs'],
    publishedAt: PUBLISHED.third,
    isPinned: true,
    content: `# 把水墨动画塞进 150KB

先摆结论：首页的动画脚本压到 130KB 以内是可以做到的，前提是**只保留一条渲染通路**。

## 预算从哪里来

首屏 JS 预算 150KB 是这么倒推的：国内移动网络下 4G 首字节到可交互的中位数大约 2.4 秒，扣掉框架运行时与样式，留给动画的全部余量就是 150KB。Three.js 的 tree-shaking 后基座约 118KB，GSAP 核心加 ScrollTrigger 约 42KB —— 两者相加已经超了。

所以真正的问题不是「怎么压」，而是「哪一条通道可以不要」。

## 砍掉的三样东西

1. **不引入 p5.js**。它的价值在设计期的草图，不在运行时的产物。
2. **不引入第二套样式引擎**。UnoCSS 与 Tailwind 并存会让原子类重复 55% 以上，同时 PostCSS 顺序会直接影响 \`@apply\` 的解析结果。
3. **不做逐帧重排**。所有形变都在着色器里用 \`uProgress\` 裁剪，主线程只改一个 uniform。

## 留下的三样

- Three.js 负责几何与材质，2D 正交场景 + GPU instancing，draw call 压在 12 以内；
- GSAP 负责时间轴，滚动与入场共用一条 master timeline；
- 服务端渲染一份 SVG 兜底，禁用 JS、无 WebGL、低端设备都落到这张图上。

## 最后

性能预算不是限制 creativity，它是让「惊艳」这件事能够被重复交付的约束条件。没有预算的动画，只能在自己机器上惊艳。`,
  },
  {
    slug: 'nextjs-15-cache',
    title: 'Next.js 15 的缓存不再猜谜：从隐式到显式',
    summary:
      'fetch 默认不再缓存、GET 路由默认不缓存。这些变化的方向只有一个：让缓存变成你必须写出来的东西。',
    categorySlug: 'frontend-engineering',
    tagSlugs: ['nextjs', 'typescript', 'architecture'],
    publishedAt: PUBLISHED.second,
    isPinned: false,
    content: `# Next.js 15 的缓存不再猜谜

Next.js 15 把一批「默认帮你缓存」的行为改成了默认不缓存。很多人第一反应是麻烦，我的判断相反：这是在把不可见的运行时状态收回到代码里。

## 三个具体变化

1. \`fetch\` 默认 \`no-store\`。想要缓存必须显式写 \`next: { revalidate: 60 }\`。
2. 路由处理器里的 GET 默认动态执行。想静态化就写 \`export const dynamic = 'force-static'\`。
3. 客户端路由缓存默认不再缓存页面片段，需要按需开启。

## 为什么这是好事

隐式缓存最难排查的地方在于：你读代码读不出行为。页面在本地是新的、线上是旧的，中间隔着一层看不见的缓存键。

改成显式之后，缓存策略变成了代码里的一行声明，review 的时候能看到，改错了也能定位。

## 落地时的两个习惯

- **每个路由至少写一行缓存意图**，哪怕是 \`force-dynamic\`。空着意味着「我还没想清楚」。
- **把 revalidate 与业务节奏对齐**：首页 60 秒，文章页按需失效，搜索页干脆不缓存。数字要能解释，不能是抄来的。

## 一点提醒

缓存策略一旦显式化，团队里就必须有约定。否则每个人各写一套，比隐式缓存更难维护。这也是我把「缓存意图必须写明」写进项目开发规范的原因。`,
  },
  {
    slug: 'seven-years-blogging',
    title: '写了七年技术博客，我删掉了三百篇',
    summary: '删掉的三百篇里，大多数是「我当时以为懂了」。留下的是那些能被人拿去做决定的东西。',
    categorySlug: 'reading-writing',
    tagSlugs: ['reading', 'writing'],
    publishedAt: PUBLISHED.first,
    isPinned: false,
    content: `# 写了七年技术博客，我删掉了三百篇

七年，四百多篇，删掉三百篇。剩下的不到一百篇，我重新读了一遍，找到了它们的共同点。

## 删掉的都是什么

- 「XX 入门教程」：官方文档比我写得好，而且不会过期。
- 「踩坑记录」：坑填完就没意义了，除非写成「为什么会有这个坑」。
- 「年度总结」：写给自己看的，放在日记里更合适。

## 留下的都是什么

留下的文章有一个共同特征：**读者能拿它去做一个决定**。

比如「这个项目该不该上 TypeScript」，比如「首页动画的预算该怎么定」。它们不提供正确答案，但提供可验证的推理过程。

## 写作对我个人的作用

写清楚一件事，比做出来难。做的时候可以试错，写的时候必须给出理由。这七年里我真正想明白的技术问题，几乎都是在写文章的过程中想明白的。

## 现在的标准

每篇发出前问自己三个问题：

1. 这篇里有没有一个别人可以直接用的结论？
2. 结论背后的推理，能不能被验证？
3. 三年后回看，它会不会显得可笑？

三个都过，才发。`,
  },
];

const categories = [
  {
    slug: 'frontend-engineering',
    name: '前端工程',
    description: '框架、构建、性能与可维护性，写给需要长期维护代码的人。',
    sortOrder: 10,
  },
  {
    slug: 'engineering-notes',
    name: '工程随笔',
    description: '架构取舍、协作方式与那些没有标准答案的判断。',
    sortOrder: 20,
  },
  {
    slug: 'reading-writing',
    name: '阅读与写作',
    description: '读过的书，写下的字，以及它们如何改变我的判断。',
    sortOrder: 30,
  },
];

const tags = [
  { slug: 'nextjs', name: 'Next.js' },
  { slug: 'typescript', name: 'TypeScript' },
  { slug: 'performance', name: '性能优化' },
  { slug: 'ink', name: '水墨' },
  { slug: 'architecture', name: '架构' },
  { slug: 'reading', name: '读书' },
  { slug: 'writing', name: '写作' },
];

async function main(): Promise<void> {
  // 不显式传 algorithm：@node-rs/argon2 的默认值就是 Argon2id，
  // 而其 Algorithm 是 const enum，在 isolatedModules 下无法直接引用成员。
  // 哈希结果以 $argon2id$ 开头，seed 输出可核对（见 docs/04-数据库设计.md 附录）。
  const passwordHash = await hash(DEMO_PASSWORD);

  // 1. 管理员账号：邮箱是唯一键，重跑只更新展示名与密码，不产生重复用户
  const admin = await prisma.user.upsert({
    where: { email: 'admin@example.com' },
    update: { displayName: '周牧', passwordHash, role: UserRole.admin, isActive: true },
    create: {
      email: 'admin@example.com',
      passwordHash,
      displayName: '周牧',
      role: UserRole.admin,
    },
  });

  // 2. 分类与标签：按 slug 幂等
  const categoryIds = new Map<string, string>();
  for (const item of categories) {
    const row = await prisma.category.upsert({
      where: { slug: item.slug },
      update: { name: item.name, description: item.description, sortOrder: item.sortOrder },
      create: item,
    });
    categoryIds.set(item.slug, row.id);
  }

  const tagIds = new Map<string, string>();
  for (const item of tags) {
    const row = await prisma.tag.upsert({
      where: { slug: item.slug },
      update: { name: item.name },
      create: item,
    });
    tagIds.set(item.slug, row.id);
  }

  // 3. 文章：按 slug 幂等，标签关联整体重写
  for (const item of posts) {
    const categoryId = categoryIds.get(item.categorySlug);
    if (!categoryId) throw new Error(`分类不存在：${item.categorySlug}`);

    const data = {
      title: item.title,
      summary: item.summary,
      content: item.content,
      categoryId,
      authorId: admin.id,
      status: PostStatus.published,
      isPinned: item.isPinned,
      allowComment: true,
      readingTime: readingMinutes(item.content),
      wordCount: countWords(item.content),
      publishedAt: item.publishedAt,
    };

    const post = await prisma.post.upsert({
      where: { slug: item.slug },
      update: data,
      create: { slug: item.slug, ...data },
    });

    await prisma.postTag.deleteMany({ where: { postId: post.id } });
    for (const tagSlug of item.tagSlugs) {
      const tagId = tagIds.get(tagSlug);
      if (!tagId) throw new Error(`标签不存在：${tagSlug}`);
      await prisma.postTag.create({ data: { postId: post.id, tagId } });
    }
  }

  // 4. 演示评论：挂在第一篇上，2 条已通过 + 1 条待审，便于后台审核页有初始数据
  const targetPost = await prisma.post.findUnique({ where: { slug: posts[0]?.slug ?? '' } });
  if (targetPost) {
    const demoComments = [
      {
        authorName: '林一',
        authorEmail: 'linyi@example.com',
        content: '预算倒推这一段很有用，我之前一直是从「能跑多快」倒推，没从首字节开始算。',
        status: CommentStatus.approved,
      },
      {
        authorName: '陈默',
        authorEmail: 'chenmo@example.com',
        content: '同样做过双样式引擎的项目，原子类重复的问题确实很难发现，只有在产物里才看得见。',
        status: CommentStatus.approved,
      },
      {
        authorName: '访客',
        authorEmail: 'guest@example.com',
        content: '请问 SVG 兜底图是构建期生成还是运行时生成？',
        status: CommentStatus.pending,
      },
    ];

    await prisma.comment.deleteMany({ where: { postId: targetPost.id } });
    for (const item of demoComments) {
      await prisma.comment.create({
        data: {
          postId: targetPost.id,
          authorName: item.authorName,
          authorEmail: item.authorEmail,
          content: item.content,
          contentHtml: toSafeHtml(item.content),
          status: item.status,
          isAdmin: false,
          createdAt: PUBLISHED.third,
        },
      });
    }

    // 计数字段与本表的真实数据保持一致，避免首页显示与详情页对不上
    const approvedCount = demoComments.filter((c) => c.status === CommentStatus.approved).length;
    await prisma.post.update({
      where: { id: targetPost.id },
      data: { commentCount: approvedCount },
    });
  }

  // 5. 站点设置：键值 + jsonb，值形态由使用方约定
  const settings: Array<{ key: string; value: unknown }> = [
    { key: 'site.title', value: { text: '未名集', en: 'SCROLL INK' } },
    { key: 'site.description', value: { text: '把复杂的前端工程，写成能读懂的文字。' } },
    { key: 'site.features', value: { comment: true, rss: true, subscribers: false } },
  ];
  for (const item of settings) {
    await prisma.setting.upsert({
      where: { key: item.key },
      update: { value: item.value as never },
      create: { key: item.key, value: item.value as never },
    });
  }

  const [userCount, postCount, commentCount] = await Promise.all([
    prisma.user.count(),
    prisma.post.count(),
    prisma.comment.count(),
  ]);
  process.stdout.write(
    `seed 完成：用户 ${userCount} 个、文章 ${postCount} 篇、评论 ${commentCount} 条\n`,
  );
}

main()
  .catch((error: unknown) => {
    process.stderr.write(`seed 失败：${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
