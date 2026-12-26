import { primaryKey } from '../lib/keyboard';

export function KeyboardHelp(): React.JSX.Element {
  const groups = [
    {
      title: '工作区与窗口',
      rows: [
        [`${primaryKey}+R / F5`, '首页刷新列表，直播重新连接当前房间，鱼吧刷新当前网页'],
        [`${primaryKey}+L`, '定位房间号 / 链接输入框'],
        [`${primaryKey}+N`, '新建副屏窗口'],
        ['Esc', '依次关闭弹层、换台、单路放大或沉浸模式'],
        ['? / F1', '打开设置中的快捷键说明'],
      ],
    },
    {
      title: '直播播放',
      rows: [
        [`${primaryKey}+W / X`, '关闭当前直播间'],
        ['Space / K', '暂停 / 继续播放'],
        ['R', '重新连接当前房间'],
        ['F', '进入 / 退出沉浸模式'],
        ['← / →', '后退 / 前进 10 秒，作用于主画面、均分首路或放大画面'],
        ['End', '回到直播，保留暂停状态'],
        ['B / Tab', '打开或关闭快捷换台，Tab 在控件上保留焦点导航'],
        ['双击画面', '放大当前一路或还原多屏，可在播放设置中关闭'],
      ],
    },
    {
      title: '鱼吧',
      rows: [
        [`${primaryKey}+W / X`, '关闭鱼吧'],
        [`${primaryKey}+R / F5`, '刷新当前鱼吧网页'],
      ],
    },
    {
      title: '声音控制',
      rows: [
        ['M', '静音 / 取消静音'],
        ['↑ / ↓', '音量增加 / 降低 5%'],
        ['S', '独听当前房间 / 取消独听'],
      ],
    },
    {
      title: '弹幕控制',
      rows: [
        ['D', '显示 / 隐藏所有弹幕'],
        ['P', '暂停 / 继续所有弹幕'],
      ],
    },
  ];
  return (
    <>
      <p>
        分屏时，先点击要操作的一侧。直播快捷键作用于鼠标最近移入或键盘聚焦的房间，默认第一路。输入文字时可正常使用字母键。
      </p>
      {groups.map((group) => (
        <section key={group.title}>
          <h3>{group.title}</h3>
          <dl className="keyboard-help">
            {group.rows.map(([key, description]) => (
              <div key={key}>
                <dt>
                  <kbd>{key}</kbd>
                </dt>
                <dd>{description}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </>
  );
}
